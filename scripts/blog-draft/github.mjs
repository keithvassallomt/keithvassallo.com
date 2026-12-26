// Read-only GitHub tools for the research stage. They reach Keith's *public* repositories
// only, so nothing from a private repository can end up in a post, and they refuse the
// repositories listed in the private excluded-repos.txt.

import { posix } from 'node:path';

const API = process.env.GITHUB_API_URL || 'https://api.github.com';
export const OWNER = 'keithvassallomt';

const README_LIMIT = 20_000;
const FILE_LIMIT = 30_000;
const PATCH_LIMIT = 3_000;

// The images list_images offers: the formats the site takes for a post's body. SVG is left
// out, since it can carry scripts, and so is GIF, which the site would flatten.
const IMAGE_FILE = /\.(png|jpe?g|webp|avif)$/i;
// Smaller files are badges and icons, not screenshots
const MIN_IMAGE_BYTES = 8_000;
const MAX_IMAGE_BYTES = 15_000_000;
// The Markdown files list_images reads for the images they show, README and docs/ first
const MAX_DOCS = 30;
const MAX_IMAGES_LISTED = 60;
const SKIPPED_DIRS = /(^|\/)(node_modules|vendor|third_party|\.github)\//;

class ToolError extends Error {}

export function clip(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[truncated: ${text.length - limit} more characters]`;
}

async function api(path, { raw = false, binary = false } = {}) {
  const res = await fetch(`${API}${path}`, {
    headers: {
      accept: raw || binary ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'keithvassallo.com-blog-draft',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ToolError(`GitHub returned ${res.status} for ${path}`);
  if (binary) return Buffer.from(await res.arrayBuffer());
  return raw ? res.text() : res.json();
}

const encodePath = (path) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

/** The nearest heading above each line of a Markdown file. */
function headingsByLine(text) {
  let heading = null;
  return text.split('\n').map((line) => {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) heading = match[1];
    return heading;
  });
}

/**
 * The images a Markdown file shows, as Markdown (`![alt](src "title")`) or as HTML
 * (`<img src alt>`), each with its alt text, title and the section it sits in.
 */
export function imagesInMarkdown(text) {
  const headings = headingsByLine(text);
  const lineAt = (index) => text.slice(0, index).split('\n').length - 1;
  const found = [];
  for (const match of text.matchAll(/!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+["']([^"']*)["'])?\s*\)/g)) {
    found.push({ src: match[2], alt: match[1].trim(), title: match[3]?.trim() || null, section: headings[lineAt(match.index)] });
  }
  for (const match of text.matchAll(/<img\b[^>]*>/gi)) {
    const attribute = (name) => new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(match[0])?.[2]?.trim() ?? null;
    const src = attribute('src');
    if (src) found.push({ src, alt: attribute('alt') ?? '', title: attribute('title'), section: headings[lineAt(match.index)] });
  }
  return found;
}

/**
 * Where an image a document shows lives in `repo`: a path relative to the document or the
 * repository's root, or a raw or blob URL into the same repository. Null for anything else.
 */
export function resolveImage(src, doc, repo) {
  if (/^https?:\/\//i.test(src)) {
    let url;
    try {
      url = new URL(src);
    } catch {
      return null;
    }
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const sameRepo = parts[0]?.toLowerCase() === OWNER.toLowerCase() && parts[1]?.toLowerCase() === repo.toLowerCase();
    if (!sameRepo) return null;
    // raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>, with the ref possibly refs/heads/<branch>
    if (url.hostname === 'raw.githubusercontent.com') {
      const rest = parts[2] === 'refs' && parts[3] === 'heads' ? parts.slice(5) : parts.slice(3);
      return rest.length ? rest.join('/') : null;
    }
    // github.com/<owner>/<repo>/blob|raw/<ref>/<path>
    if (url.hostname === 'github.com' && ['blob', 'raw'].includes(parts[2])) return parts.length > 4 ? parts.slice(4).join('/') : null;
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || src.startsWith('#')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(src.replace(/[?#].*$/, ''));
  } catch {
    return null;
  }
  const joined = decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(doc), decoded);
  const normal = posix.normalize(joined);
  return normal.startsWith('..') || normal === '.' ? null : normal;
}

export function createGitHubTools(excluded) {
  const repos = new Map();

  async function publicRepo(name) {
    if (!/^[\w.-]+$/.test(name)) throw new ToolError(`"${name}" is not a repository name`);
    if (excluded.has(name.toLowerCase())) throw new ToolError(`${name} is excluded from the blog. Choose another subject.`);
    if (!repos.has(name)) repos.set(name, await api(`/repos/${OWNER}/${name}`));
    const repo = repos.get(name);
    if (!repo || repo.private) throw new ToolError(`There is no public repository named ${name}`);
    return repo;
  }

  const handlers = {
    async list_repositories() {
      const all = [];
      for (let page = 1; ; page++) {
        const batch = await api(`/users/${OWNER}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
        all.push(...batch);
        if (batch.length < 100) break;
      }
      return all
        .filter((repo) => !repo.private && !excluded.has(repo.name.toLowerCase()))
        .map((repo) => ({
          name: repo.name,
          description: repo.description,
          language: repo.language,
          topics: repo.topics,
          homepage: repo.homepage || null,
          fork: repo.fork,
          archived: repo.archived,
          created: repo.created_at.slice(0, 10),
          last_push: repo.pushed_at.slice(0, 10),
          stars: repo.stargazers_count,
          open_issues: repo.open_issues_count,
        }));
    },

    async get_repository({ repo: name }) {
      const repo = await publicRepo(name);
      const base = `/repos/${OWNER}/${name}`;
      const [readme, languages, root, commits, releases, tags] = await Promise.all([
        api(`${base}/readme`, { raw: true }),
        api(`${base}/languages`),
        api(`${base}/contents/`),
        api(`${base}/commits?per_page=15`),
        api(`${base}/releases?per_page=5`),
        api(`${base}/tags?per_page=5`),
      ]);
      return {
        name: repo.name,
        url: repo.html_url,
        description: repo.description,
        homepage: repo.homepage || null,
        license: repo.license?.spdx_id ?? null,
        fork: repo.fork,
        archived: repo.archived,
        created: repo.created_at.slice(0, 10),
        last_push: repo.pushed_at.slice(0, 10),
        default_branch: repo.default_branch,
        stars: repo.stargazers_count,
        languages: Object.keys(languages ?? {}),
        root: (root ?? []).map((entry) => `${entry.name}${entry.type === 'dir' ? '/' : ''}`),
        recent_commits: (commits ?? []).map(summariseCommit),
        releases: (releases ?? []).map((release) => ({
          tag: release.tag_name,
          name: release.name,
          published: release.published_at?.slice(0, 10) ?? null,
          prerelease: release.prerelease,
          notes: clip(release.body ?? '', 2_000),
        })),
        tags: (tags ?? []).map((tag) => tag.name),
        readme: readme ? clip(readme, README_LIMIT) : null,
      };
    },

    async list_images({ repo: name }) {
      const repo = await publicRepo(name);
      const tree = await api(`/repos/${OWNER}/${name}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`);
      const blobs = (tree?.tree ?? []).filter((entry) => entry.type === 'blob' && !SKIPPED_DIRS.test(entry.path));
      const sizes = new Map(blobs.map((entry) => [entry.path, entry.size]));
      const rank = (path) => (/^readme\.md$/i.test(path) ? 0 : path.startsWith('docs/') ? 1 : 2 + path.split('/').length);
      const docs = blobs
        .filter((entry) => /\.(md|markdown|mdx)$/i.test(entry.path))
        .map((entry) => entry.path)
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
        .slice(0, MAX_DOCS);
      const texts = await Promise.all(docs.map((doc) => api(`/repos/${OWNER}/${name}/contents/${encodePath(doc)}`, { raw: true })));
      // Each image once, in the order the docs show it, with every place it appears
      const images = new Map();
      docs.forEach((doc, index) => {
        for (const found of imagesInMarkdown(texts[index] ?? '')) {
          const path = resolveImage(found.src, doc, name);
          const size = path ? sizes.get(path) : undefined;
          if (!path || !IMAGE_FILE.test(path) || size === undefined || size < MIN_IMAGE_BYTES || size > MAX_IMAGE_BYTES) continue;
          if (!images.has(path)) images.set(path, { path, size_kb: Math.round(size / 1000), shown_in: [] });
          const entry = images.get(path);
          if (entry.shown_in.length < 3) entry.shown_in.push({ doc, section: found.section, alt: found.alt, title: found.title });
        }
      });
      const shown = [...images.values()];
      // Files beside the docs' own images are most likely real screenshots too, so they come
      // first, ahead of plans and mockups elsewhere in the repository
      const shownDirs = new Set(shown.map((image) => posix.dirname(image.path)));
      const otherRank = (path) => (shownDirs.has(posix.dirname(path)) ? 0 : path.startsWith('docs/') ? 1 : 2 + path.split('/').length);
      const others = blobs
        .filter((entry) => IMAGE_FILE.test(entry.path) && !images.has(entry.path) && entry.size >= 20_000 && entry.size <= MAX_IMAGE_BYTES)
        .map((entry) => entry.path)
        .sort((a, b) => otherRank(a) - otherRank(b) || a.localeCompare(b));
      return {
        repo: name,
        images: shown.slice(0, MAX_IMAGES_LISTED),
        ...(shown.length > MAX_IMAGES_LISTED ? { more_images: shown.length - MAX_IMAGES_LISTED } : {}),
        other_image_files: others.slice(0, 30),
        ...(others.length > 30 ? { more_other_files: others.length - 30 } : {}),
      };
    },

    async list_directory({ repo, path }) {
      await publicRepo(repo);
      const entries = await api(`/repos/${OWNER}/${repo}/contents/${encodePath(path)}`);
      if (!Array.isArray(entries)) throw new ToolError(`${path || '/'} is not a directory in ${repo}`);
      return entries.map((entry) => ({ name: entry.name, type: entry.type, size: entry.size }));
    },

    async read_file({ repo, path }) {
      await publicRepo(repo);
      const file = await api(`/repos/${OWNER}/${repo}/contents/${encodePath(path)}`);
      if (!file) throw new ToolError(`${path} does not exist in ${repo}`);
      if (Array.isArray(file)) throw new ToolError(`${path} is a directory; use list_directory`);
      const text = file.content
        ? Buffer.from(file.content, 'base64').toString('utf8')
        : await api(`/repos/${OWNER}/${repo}/contents/${encodePath(path)}`, { raw: true });
      if (text.includes('\u0000')) throw new ToolError(`${path} is a binary file`);
      return clip(text, FILE_LIMIT);
    },

    async list_commits({ repo, path }) {
      await publicRepo(repo);
      const query = path ? `&path=${encodeURIComponent(path)}` : '';
      return ((await api(`/repos/${OWNER}/${repo}/commits?per_page=30${query}`)) ?? []).map(summariseCommit);
    },

    async get_commit({ repo, sha }) {
      await publicRepo(repo);
      const commit = await api(`/repos/${OWNER}/${repo}/commits/${encodeURIComponent(sha)}`);
      if (!commit) throw new ToolError(`No commit ${sha} in ${repo}`);
      let budget = 20_000;
      return {
        sha: commit.sha.slice(0, 10),
        url: commit.html_url,
        date: commit.commit.author?.date?.slice(0, 10) ?? null,
        message: clip(commit.commit.message, 4_000),
        files: commit.files.map((file) => {
          const patch = clip(file.patch ?? '', Math.min(PATCH_LIMIT, Math.max(budget, 0)));
          budget -= patch.length;
          return { file: file.filename, status: file.status, additions: file.additions, deletions: file.deletions, patch };
        }),
      };
    },

    async list_issues({ repo, state }) {
      await publicRepo(repo);
      const issues = (await api(`/repos/${OWNER}/${repo}/issues?state=${state}&per_page=30`)) ?? [];
      return issues.map((issue) => ({
        number: issue.number,
        kind: issue.pull_request ? 'pull request' : 'issue',
        title: issue.title,
        state: issue.state,
        opened: issue.created_at.slice(0, 10),
        closed: issue.closed_at?.slice(0, 10) ?? null,
        comments: issue.comments,
        labels: issue.labels.map((label) => label.name),
        excerpt: clip(issue.body ?? '', 500),
      }));
    },

    async read_issue({ repo, number }) {
      await publicRepo(repo);
      const base = `/repos/${OWNER}/${repo}/issues/${number}`;
      const [issue, comments] = await Promise.all([api(base), api(`${base}/comments?per_page=20`)]);
      if (!issue) throw new ToolError(`No issue or pull request #${number} in ${repo}`);
      return {
        url: issue.html_url,
        title: issue.title,
        state: issue.state,
        author: issue.user.login,
        opened: issue.created_at.slice(0, 10),
        body: clip(issue.body ?? '', 10_000),
        comments: (comments ?? []).map((comment) => ({
          author: comment.user.login,
          date: comment.created_at.slice(0, 10),
          body: clip(comment.body ?? '', 2_000),
        })),
      };
    },
  };

  /** Runs one tool call and returns its result as text, reporting failures to the model. */
  async function run(name, args) {
    const handler = handlers[name];
    if (!handler) return JSON.stringify({ error: `Unknown tool ${name}` });
    try {
      const result = await handler(args);
      return typeof result === 'string' ? result : JSON.stringify(result);
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      return JSON.stringify({ error: error.message });
    }
  }

  /**
   * One image file's bytes from a public repository, for a post's body. Not a tool: the job
   * fetches the images the model chose, once it has chosen them.
   */
  async function imageBytes(name, path) {
    await publicRepo(name);
    if (typeof path !== 'string' || !IMAGE_FILE.test(path)) throw new ToolError(`${path} is not a PNG, JPEG, WebP or AVIF image`);
    const bytes = await api(`/repos/${OWNER}/${name}/contents/${encodePath(path)}`, { binary: true });
    if (!bytes) throw new ToolError(`${path} does not exist in ${name}`);
    if (bytes.length > MAX_IMAGE_BYTES) throw new ToolError(`${path} is larger than ${MAX_IMAGE_BYTES / 1e6} MB`);
    return bytes;
  }

  /**
   * What Keith has committed and released in his public repositories since a date, as text
   * for the ideas desk: gathered by code, so pitching needs no tool calls. Forks, archived
   * repositories and excluded ones are left out, and so are the site's own "Published blog
   * post" commits. Ends with his other projects, which may still be worth a showcase.
   */
  async function recentActivity({ since, maxRepos = 12, maxCommits = 25 }) {
    const all = (await handlers.list_repositories()).filter((repo) => !repo.fork && !repo.archived);
    const active = all.filter((repo) => repo.last_push >= since).slice(0, maxRepos);
    const sections = await Promise.all(
      active.map(async (repo) => {
        const base = `/repos/${OWNER}/${repo.name}`;
        let commits, releases;
        try {
          [commits, releases] = await Promise.all([
            api(`${base}/commits?since=${since}T00:00:00Z&per_page=${maxCommits * 2}`),
            api(`${base}/releases?per_page=5`),
          ]);
        } catch (error) {
          // An empty repository answers 409. One unreadable repository mustn't cost the digest
          if (!(error instanceof ToolError)) throw error;
          return null;
        }
        const work = (commits ?? []).map(summariseCommit).filter((commit) => !/^(Published|Updated|Unpublished) blog post\b|^Merge /i.test(commit.message));
        const released = (releases ?? []).filter((release) => !release.draft && (release.published_at ?? '') >= since);
        if (!work.length && !released.length) return null;
        return [
          `## ${repo.name}${repo.created >= since ? ' (new repository)' : ''}`,
          '',
          repo.description || 'No description.',
          ...(repo.homepage ? [`Homepage: ${repo.homepage}`] : []),
          '',
          ...released.map((release) => `Release ${release.tag_name}${release.name && release.name !== release.tag_name ? ` "${release.name}"` : ''}, ${release.published_at.slice(0, 10)}: ${clip((release.body ?? '').replace(/\s+/g, ' ').trim(), 600) || 'no notes'}`),
          ...(released.length ? [''] : []),
          `Commits since ${since}${work.length > maxCommits ? ` (the latest ${maxCommits} of ${work.length} or more)` : ''}:`,
          ...work.slice(0, maxCommits).map((commit) => `- ${commit.date} ${commit.message}`),
        ].join('\n');
      }),
    );
    const shown = new Set(active.map((repo) => repo.name));
    const others = all.filter((repo) => !shown.has(repo.name)).slice(0, 30);
    return [
      ...sections.filter(Boolean),
      ...(others.length
        ? [`## His other public projects\n\n${others.map((repo) => `- ${repo.name}: ${repo.description || 'no description'} (last push ${repo.last_push})`).join('\n')}`]
        : []),
    ].join('\n\n');
  }

  return { definitions: TOOL_DEFINITIONS, run, imageBytes, recentActivity };
}

function summariseCommit(commit) {
  return {
    sha: commit.sha.slice(0, 10),
    date: commit.commit.author?.date?.slice(0, 10) ?? null,
    message: clip(commit.commit.message.split('\n')[0], 200),
  };
}

const repoParam = { type: 'string', description: `Repository name under ${OWNER}, for example "loft"` };

function tool(name, description, properties = {}) {
  return {
    type: 'function',
    name,
    description,
    strict: true,
    parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  };
}

const TOOL_DEFINITIONS = [
  tool(
    'list_repositories',
    `Lists ${OWNER}'s public repositories, most recently pushed first, with description, language, dates and whether each is a fork or archived.`,
  ),
  tool(
    'get_repository',
    'Overview of one repository: metadata, languages, top-level files, the 15 latest commits, recent releases and tags, and the README.',
    { repo: repoParam },
  ),
  tool(
    'list_images',
    "The screenshots and diagrams a repository's README and docs show, each with its path, the documents and sections it appears in, and the alt text and title it has there. Also lists other image files the docs don't show, those beside the docs' images first.",
    { repo: repoParam },
  ),
  tool('list_directory', 'Lists the files and folders at a path in a repository. Use "" for the root.', {
    repo: repoParam,
    path: { type: 'string', description: 'Folder path, or "" for the root' },
  }),
  tool('read_file', 'Reads a text file from a repository at its default branch. Long files are truncated.', {
    repo: repoParam,
    path: { type: 'string', description: 'File path, for example "src/main.py"' },
  }),
  tool('list_commits', 'The 30 most recent commits in a repository, optionally only those touching one path.', {
    repo: repoParam,
    path: { type: 'string', description: 'Limit to commits touching this path, or "" for all' },
  }),
  tool('get_commit', 'One commit in full: message, changed files and (truncated) diffs.', {
    repo: repoParam,
    sha: { type: 'string', description: 'Commit SHA, full or abbreviated' },
  }),
  tool('list_issues', 'The 30 most recently updated issues and pull requests in a repository.', {
    repo: repoParam,
    state: { type: 'string', enum: ['open', 'closed', 'all'] },
  }),
  tool('read_issue', 'One issue or pull request with its discussion.', {
    repo: repoParam,
    number: { type: 'integer' },
  }),
];
