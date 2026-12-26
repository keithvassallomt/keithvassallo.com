# The blog admin

`keithvassallo.com/admin` is where blog posts are written, generated, revised, published,
scheduled, pinned and deleted, from a laptop or a phone. [blog-admin-plan.md](blog-admin-plan.md)
is the plan it was built from, stage by stage; this page is how it fits together now.

## Where things live

| Part | What it is |
| --- | --- |
| `src/admin/` | The admin itself: a Vue app, loaded only by `src/pages/admin/index.astro` |
| `src/pages/admin/posts.json.ts` | The posts on `main`, the categories, project ids and the pin, rebuilt with every deploy |
| `infrastructure/blog-admin/` | The AWS side, one CDK stack: sign-in (Cognito), the API (one Lambda), the table and bucket, the scheduler, the notifier, and the two roles the workflows use ([README](../infrastructure/blog-admin/README.md)) |
| `.github/workflows/blog-admin-site.yml` | Site jobs: publish, update, unpublish, delete and pin. Runs `scripts/blog-admin/site-job.mjs` |
| `blog-ai.yml` in blog-private | AI jobs: generate, revise and new covers, the weekly draft included. Runs `scripts/blog-admin/ai-job.mjs` with the private material |
| `public/admin-sw.js` | The service worker: notifications on the devices allowed in Settings, and the app's own files kept for opening offline |
| `public/admin.webmanifest`, `public/admin-icons/` | The installed app: its icons (drawn by `scripts/admin-icons.mjs`), long-press shortcuts and the share target |
| `scripts/blog-draft/` | The AI's building blocks: the stages of a generate job (`pipeline.mjs`), the prompts, the OpenAI and Anthropic clients behind one switch (`llm.mjs`), the write and check loop, the cover, the research tools, the images it takes from GitHub, and a dry run (`try.mjs`) |
| `src/lib/post-checks.mjs` | The writing guide's rules, shared by the editor and the AI jobs |
| `src/lib/post-file.mjs` | Reading and writing a post's `index.md` |
| `src/lib/private-notes.mjs` | The format of the ideas and style lessons files in blog-private, and saving them on GitHub |

Drafts live in the admin's table and bucket, not in the repo; `main` holds only what's live, plus
any post committed by hand with `draft: true`. Posts on `main` open in the admin by copying them in.

## How a job runs

Publishing and the AI both need more than a Lambda can give: a full site build, and for the AI,
several minutes and the private material. So the API records a job, starts a GitHub Actions
workflow with the job's id, and the workflow reports each stage back on the job, which the
editor follows. The workflows sign in to AWS through GitHub's OIDC, each to a role that only
its repository's `main` branch can take.

- **Site jobs** write the post from the admin's copy into `src/content/blog/<slug>/`, check the
  production build, commit to `main`, and wait for the CodePipeline run that deploys that commit.
  A dry run ("Check the build") stops before the commit.
- **AI jobs** save their result as a new version of the post, with History snapshots either side,
  and keep their notes (the brief, sources, questions, checks, reasoning summaries and cost) under
  `ai/` in the bucket. The post is locked while one runs.
- **Scheduled posts** get a one-off EventBridge Scheduler timer that starts the same publish.
- **The weekly run** is an EventBridge Scheduler timer, Saturdays at 09:00 UK time, that calls
  the API's Lambda (`timer()` in `lambda/api/weekly.mjs`). It reads the Weekly settings first: if
  the run is off, the week is skipped or the month's AI spending has reached the cap, it records
  why as a skipped run. Otherwise it creates a post, with any topic set on the Weekly page as its
  notes, and starts a generate job like any other, so it needs the GitHub token in Settings. With
  no topic set, the generate job takes the idea at the top of the queue (below). Run it now on the Weekly
  page does the same, without the checks. It used to be `blog-ai.yml`'s own GitHub schedule, until
  that never fired on its first Saturday (31 October 2026).

## How a post is generated

`scripts/blog-draft/pipeline.mjs` is the whole flow, and `scripts/blog-draft/try.mjs` runs the
same stages on a laptop without the admin, to try a change before it runs for real.

1. **Pitches**, only when the post has no notes and no body, and the ideas queue is empty. A
   cheap model is given a digest of the last four weeks of commits and releases in Keith's public
   repositories, gathered by code, and searches the week's tech news. It pitches eight posts,
   best first. The code holds it to exactly three from his commits (sent back once if not), then
   picks which is written: the best-ranked pitch the mix allows, which is never two posts about
   his own work running and one such post after two that weren't (the Weekly page sets that
   number, from one to four). The history comes from the briefs the workflow saves in
   blog-private. The other seven pitches stay beside the draft as cards (below).
2. **Research.** A short fact sheet for the writer, or for one of his apps the files that
   describe it (read in full) and up to six screenshots.
3. **Writing.** One pass by the writer, in Keith's voice from the start, replying in Markdown
   (`post-format.mjs` reads it into the post's fields, with five other titles). The checks, the
   kind of post's own rules (`FORMS` in `prompts.mjs`: its word range, no code blocks in a take
   or a showcase, screenshots in a showcase), the private-material check and a draft build send
   it back up to three times.
4. **Bus test.** A different model scores the draft out of 5 as a bored tech person would. Below
   the bar, the writer gets one punch-up, which stands unless it fails the checks or scores lower.
   If the job's own pick is still below the bar after that, the next pitch the mix allows is
   written too, and the better of the two is kept.
5. **Fact check.** Facts only: a wrong one is corrected in place by an exact replacement, a
   doubtful one is flagged in the AI notes.
6. **Cover**, then the save. A showcase gets a real screenshot, put on the blog's dark ground
   by code (`screenshot-cover.mjs`, no image model): the first one the post shows that is big
   enough to be a screenshot, so an avatar or a thin strip is passed over. Every other post,
   and a showcase with no such screenshot, gets a drawing of a literal, funny scene in the
   house style chosen in Settings (`src/lib/cover-styles.mjs`, clay models unless changed). The writer proposes three
   scenes: the first is drawn, and the others wait under Other covers in Details, beside the
   post's own screenshots, any of which can become the cover in the browser. Both kinds take
   the category's colour from `src/styles/blog-palette.css`.

Before a generate job starts, it catches up on what Keith has published since the last one
(`scripts/blog-admin/learn.mjs`), looking only at posts that went live from 27 December 2026 on.
A post that is mostly his own words joins his voice samples as
`voice/published-<date>-<slug>.md` in blog-private, of which the writer reads the newest three:
one he wrote himself, or an AI draft of which at least half the published text is sentences
he wrote or changed by hand (`HEAVY_EDIT`). A draft published much as the AI left it is not a
sample, since it would teach the writer its own voice back. Where the AI drafted the post, a
model compares its last version with what he published and saves up to three style lessons
from his edits, once for each post. Both are commits in blog-private, and the draft's AI notes
say what was learned.

`scripts/blog-draft/regress.mjs` writes the five saved briefs in blog-private's `regression/`
folder again and sets the bus test's scores beside the ones on record, for checking a change to
the prompts or the models before it goes live. Each case is written by the model its scores on
record were written by, unless `--model` names another.

The model chosen in the admin is the writer, from OpenAI or Anthropic (a name starting `claude-`
goes to Anthropic). With `ANTHROPIC_API_KEY` set in blog-private, the other stages run on Claude
models whichever writes (`stageModels` in `llm.mjs`); without it, everything runs on OpenAI. The
cover is always OpenAI's image model.

## Ideas and style lessons

The Ideas page is `notes/ideas.md` in blog-private and the Style lessons page is
`instructions/keith-feedback.md`, read and saved through GitHub's Contents API with the token in
Settings, so each change is a commit there. Each save reads the file and writes it back against
its sha, and does it again if something else saved in between, so an edit on the phone and a job
finishing at the same moment both land.

- Each idea is a `## ` heading with a comment holding its id and the day it was added. The file
  is a queue, oldest first: a new idea goes at the end, unless Write this one next puts it at the
  top, and Make next moves one there.
- Generating an empty post, which is what the weekly run does, takes the idea at the top: the API
  removes it from the file and puts its words in the post's notes for the AI. Draft now does the
  same for any idea. The idea comes out before the post is made, so two runs can't take the same
  one, and git keeps it if anything fails after.
- Lessons are bullets under dated headings. Revisions add a section named after the post; lessons
  added by hand go under "added by Keith"; lessons from his edits before publishing say so. An
  edit changes only that lesson's lines.
- `notes/pitch-picks.md` records what Keith did with the pitches: one line each time he has a
  card written instead of the job's pick, keeps one for later or asks for a fresh batch. Only
  the ideas desk reads it, to learn what to pitch.

The AI job saves its lessons the same way, with the workflow's own token, as it goes; the
workflow commits only the brief at the end.

## Your ideas, your angle and your words

A post made from one of Keith's ideas is about that idea: there are no pitches, and the research
is about it alone.

- **Cards.** A draft comes with the posts it could have been instead, on the post as `pitches`
  and in the editor's Pitches panel: the seven pitches the job didn't write, or, when Keith's
  idea didn't say what he thinks, the other angles the evidence supports (the first angle is
  the one written, and the draft asks whether it matches his view). `POST /posts/{id}/pitches`
  takes `{ action, id }`. `write` has that card written instead: a pitch is written without
  pitching again, an angle goes into the brief in his words and the new run (`resumeFrom`)
  reuses the first run's evidence with a smaller search budget. `later` adds the card to his
  ideas. `fresh` replaces the pitches with a new batch and leaves the draft alone (a generate
  job with `pitchOnly`, about ten cents). The draft a card replaces stays in History.
- **Needs you.** Until 26 December 2026 the research stopped to ask for his angle instead. A
  post still waiting from then shows as Needs you and is answered as before (`answers` on
  `POST /posts/{id}/generate`).
- **Gaps.** Where a draft needs Keith's own experience or verdict, the AI leaves a
  `> [!KEITH] label` blockquote with the question on the next line (three at most), instead of
  inventing it. The preview shows each as a dashed yellow box; the editor's For you panel, which
  appears only while there are gaps, and Checks list them; and both the Publish dialog and the API refuse to publish while one is left.
  What he types in For you replaces the gap word for word.
- **Questions.** The draft's `questions` are a field of the post (`{ id, text, answer, left }`), so
  answers save with the post as he types, in the Revise panel. A revision sends answered ones
  as his own statements and left-out ones as settled, and returns the questions still open.
- **Revise.** One panel takes everything Keith wants changed: what he asks for in his own
  words, notes pinned to passages (select text in the preview, or tap a paragraph on a phone),
  and his answers. A touch-up changes what he asked for and leaves the rest alone. A rewrite
  (`scope: 'rewrite'`) starts again from the brief, then meets the bus test and one punch-up as a
  first draft does. Each revision is kept on the post's `thread` (what he asked, what changed),
  which the panel shows and the next revision reads, so a new request doesn't undo an old one.
- **The brief.** The post's notes for the AI, shown as Brief above the editor. Generate reads all
  of it. Once the AI has drafted the post it is read-only until Keith chooses Edit brief and
  rewrite. A revision sends only the lines added or edited since a run last read them: Generate
  and Revise record the notes they read as `notesSeen` on the post. Deleted lines don't go,
  since a note he's done with may simply have been handled. A post drafted before `notesSeen`
  existed compares against the snapshot of the job that generated it.
- **Keith's structure.** When the notes set out how the post is built or the points it must make,
  the research sets `keiths_structure` in the brief. The writer then keeps all of his points in
  his order, where an earlier pipeline cut a post down to one example and turned 18 arguments
  into one anecdote (21 November 2026). The brief's `max_words` lets such a post run past the
  usual 2,500-word check, up to 6,000. The job stores it on the post as `maxWords`, which the
  editor's checks and later revisions use, beside `form`, the kind of post, whose own word range
  binds the AI's writing only.

## Images from GitHub

The AI can put screenshots in a post's body, taken from the docs of Keith's public repositories.
Until 5 December 2026 it couldn't: its prompts said no images exist yet, and the checks rejected
any it referenced, so a revision asking for images still came back without any, and the
DigiMem and Backtrack screenshots went in by hand.

- **`list_images`** (`scripts/blog-draft/github.mjs`) is a research tool. It reads a repository's
  README and docs (30 Markdown files at most, README and `docs/` first) and returns the PNG,
  JPEG, WebP and AVIF images they show, each with the documents, sections and alt text it
  appears with there. It also lists the image files no doc shows, those beside the docs' images
  first, since mockups and plans live elsewhere.
- **Generate.** For a post about a repository, the research chooses up to six in the brief's
  `images`. The job fetches them, re-encodes each as WebP at no more than 2,400 px a side, as the
  editor does with an upload, and names them the same way (`home-syncing-lhh0.webp`). The writing
  passes see them as `available_images` and may reference only those.
- **Revise.** A revision has no research stage, so it looks for images only when Keith's request,
  comments, answers or new notes mention images, screenshots or pictures ("photos" doesn't count,
  since DigiMem is about them). A short search with the GitHub tools picks them, at low effort.
- Only the images the final body uses go to the post's files in the bucket. The AI notes say which
  file each came from and that its alt text needs checking: the model never sees the image, so its
  alt text comes from the docs or, for an image no doc shows, from the file's name.

The checks now also flag an image with no alt text, or with the editor's "Describe the image"
placeholder, which went live on all eight of those hand-added screenshots.

## Notifications

The notifier Lambda reads the table's change stream, filtered to jobs. When a job ends, it sends
an email to `keith@vassallo.cloud` through SES, and a Web Push notification to each device
allowed in Settings, for the events chosen there. A draft's message says how many gaps and
questions are waiting. Cancelled jobs, dry runs and pin changes stay
quiet. Push needs a VAPID key pair: the public key is in `cdk.json`, the private key in the SSM
parameter `/blog-admin/vapid-private-key`. An open admin tab shows the notification as a toast as
well. On an iPhone, notifications only work once the admin is added to the home screen.

## The installed app

The admin installs to a phone's home screen as its own app, with its own icons (redrawn by
`node scripts/admin-icons.mjs`), and a long press on the icon offers New idea, Posts and Weekly.
The service worker keeps the page and the build's files, so it opens without a connection;
anything that needs the API still needs one.

On Android, the installed admin is in the share sheet. Sharing a page opens it at
`/admin?share-title=…&share-text=…&share-url=…`, which `src/admin/share-target.js` turns into the
Ideas screen's own address before the router starts, so it survives a sign-in. iPhones don't
support share targets for web apps.

A daily rule (08:00 UTC) also runs the notifier to check the GitHub token: it warns 14 days and 3
days before the token expires, and once it has. Every screen shows a banner from 14 days out.

The API starts workflows with the GitHub token saved in Settings: a fine-grained token with
Actions and Contents read and write on this repository and blog-private.

## Running it locally

```bash
npm run dev
```

Then open `http://localhost:4321/admin`. Sign-in, the API and the jobs are the real ones, since
`localhost:4321` is an allowed sign-in address; only the page is local.
