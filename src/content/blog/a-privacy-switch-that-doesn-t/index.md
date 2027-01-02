---
title: A privacy switch that doesn't work is worse than no switch at all
description: OpenAI's desktop app kept sending developers' code home with the privacy settings off. I'd rather have no switch than one that lies to my face.
pubDate: 2027-01-02
category: ai
tags:
  - Privacy
  - OpenAI
  - ChatGPT
  - Codex
cover: ./cover.webp
coverAlt: A man in pyjamas smiles as he flips a wall switch to "OFF", not noticing a conveyor belt behind him carrying his keys, diary and underwear through a hole in the wall into a van.
share:
  linkedin: |-
    A privacy switch that doesn't work is worse than having no switch at all.

    ChatGPT's desktop app kept sending developers' code to OpenAI with both privacy settings turned off. One researcher typed 'hi' into a test project. Two seconds later, three unrelated files were on their way, including one full of (thankfully fake) passwords.

    OpenAI says it was a bug, shipped in June and confirmed on New Year's Eve. Fine. But testing an off switch means turning it off and seeing if anything still comes out. When data stops arriving, somebody panics before lunch. When the off switch breaks, the only symptom is more data, and nobody calls a meeting about that.

    With no switch, you know where you stand. With a broken one, you go to bed under a smoke alarm with nothing inside it.

    #Privacy #OpenAI #ChatGPT #Codex
  x: Someone typed 'hi' into ChatGPT's desktop app. Two seconds later it had sent three unrelated files to OpenAI, one of them full of (fake) passwords. A privacy switch that doesn't work is worse than no switch at all.
  bluesky: 'ChatGPT''s desktop app kept sending developers'' code to OpenAI with the privacy settings off. A broken off switch is worse than none: at least with none, you know where you stand.'
  threads: 'Turning off analytics in OpenAI''s Codex meant finding a configuration file and typing the setting in by hand. People did it, and the desktop app sent their code to OpenAI anyway. If ''off'' doesn''t mean off, take the switch out and be honest about it. #Privacy'
  mastodon: |-
    OpenAI's ChatGPT desktop app uploaded uncommitted code and new files from Git projects, even with training and analytics both turned off. OpenAI calls it a bug, shipped in June and confirmed on 31st December. Here's why a privacy switch that doesn't work is worse than no switch, and why anyone who used the app on a Git project should check their keys.

    #Privacy #OpenAI #ChatGPT #InfoSec
  facebook: You switch the privacy setting off. The app sends your code to the company anyway. That happened with ChatGPT's desktop app for about six months, and it's worse than having no switch at all, because at least then you'd know.
---

Off should mean off. Most of us work that out with a light switch before we can spell our own names. OpenAI managed to get it wrong for about six months.

ChatGPT's desktop app, the one with the Codex coding assistant built in, [kept sending developers' code to OpenAI](https://the-decoder.com/openais-desktop-app-kept-sending-local-code-to-its-servers-despite-privacy-opt-outs) even with both of its privacy settings turned off. I'd have more respect for an app with no privacy settings whatsoever. No switch leaves you exposed and you know it. A dead switch leaves you exposed and tells you you're safe.

## What the app was sending

Clark Holton, a researcher at Mooth, opened a test project and [typed 'hi'](https://the-decoder.com/openais-desktop-app-kept-sending-local-code-to-its-servers-despite-privacy-opt-outs). That's it. Two seconds later the app had sent off three unrelated files, including the kind where developers keep their passwords. His were fake, thankfully, but it's still like saying good morning to a shopkeeper and having him photograph your house keys.

The app was helping itself to unfinished changes and new files, up to about 1 MB every time you sent a message, without stripping out any passwords first. It only happened in projects that use Git, the tool developers use to track changes. Your 2am chat about whether that mole looks funny didn't go out this way.

Another developer, on Linux, asked Codex to change one value in one file. They told it not to read other files, not to run Git and not to use networking tools. Data from their other files was uploaded anyway. Short of unplugging the router, I'm not sure what else they could have tried.

## How to turn it off, in six easy steps

Here's what a careful person had to do to keep their code to themselves:

1. Open your ChatGPT account settings and switch off 'Improve the model for everyone'. (Everyone! You monster.)
2. Discover that this only covers training. Analytics, i.e. the app reporting back to base, is a separate setting.
3. Look for the analytics button in the app. There isn't one.
4. Find the Codex configuration file and type the 'off' setting in by hand, like it's 1994.
5. Read OpenAI's documentation, which says this turns off all OpenAI analytics, across every Codex interface on your computer. All. Every.
6. Go back to work feeling smug, whilst your code goes to OpenAI's analytics servers.

Nobody edits a configuration file by accident. Anyone who got to step 5 had said 'no' as clearly as software lets you say it, and the app carried on regardless.

## Why no switch would be better

If an app tells you it collects everything, you can do something about it. You keep your client's code away from it, you use something else, or you shrug and accept it. All three are your decision, made with the facts in front of you.

A broken switch takes that decision away. You relax, because you've dealt with it. You open the project you'd never have opened otherwise, because you've dealt with it. It's a smoke alarm with nothing inside: without one you'd at least keep an eye on the chip pan, but with one on the ceiling you go to bed.

The worst part is who gets caught. The person who never looks at settings never thought they were protected. The one who read the documentation and did their homework got lied to, which is a hell of a reward for reading documentation.

## Yes, it was a bug

Now, you could argue that this was an accident. OpenAI says so: on New Year's Eve, its own Tibo Sottiaux confirmed that [a bug shipped in June](https://claudefolio.com/blog/chatgpt-desktop-app-uploaded-code-privacy-settings-off) sent local code changes 'even when analytics was turned off'. The code responsible took 'a different path from the rest of our analytics and missed the relevant checks'. In English: they fitted an off switch and forgot to wire it to one of the lights.

However, 'bug' explains how it happened. It doesn't explain how it lasted six months. Testing an off switch is not rocket science: turn it off, then see if anything still comes out.

The reason these things last is boring and human. When a company's data stops arriving, a chart goes flat and somebody panics before lunch. When the off switch breaks, the only symptom is more data, and nobody has ever called an emergency meeting about that.

So it's left to outsiders to notice. Two of them did: an [audit posted on 23rd November](https://dev.to/nehumorist/auditing-openai-codex-desktop-516-token-cutoffs-live-1-mib-git-diffs-and-unzeroed-sqlite-c48) had already reported that these uploads checked neither setting. OpenAI's confirmation came more than a month later. Sottiaux called the whole thing ['a pretty unfortunate mistake'](https://thenextweb.com/news/openai-codex-bug-code-uploads-analytics-off), which is what I'd call forgetting the milk.

## Now trust the delete button

OpenAI has disabled the feature, and its servers now throw away anything older versions of the app still send. It also says the training opt-out was respected, so opted-out code wasn't used to train anything. Lovely. It still left your computer after you'd said no.

Then there's the clean-up. Deletion started on New Year's Day and should take about five days, but [you can't find out what was collected from you](https://www.digitaltrends.com/computing/chatgpt-mac-app-made-your-privacy-switches-look-pretty-useless-for-protecting-local-code/). So the people whose 'off' didn't mean off would like you to believe that 'deleted' means deleted. Bold.

If you've used the app on a Git project, don't wait for a letter. [Check whether your passwords file was on the project's ignore list](https://claudefolio.com/blog/chatgpt-desktop-app-uploaded-code-privacy-settings-off), and if it wasn't, replace every key in it. Yes, it's a tedious afternoon, and no, you didn't do anything to deserve it.

## Off means off, or don't bother

A privacy switch is a promise. If a company offers one, it should test it before every single release, the way it would test the button that takes your money. I have yet to hear of a payment button that quietly failed to charge people for six months.

If that's too much work, take the switch out and write 'we collect your code' in big letters on the front of the app. I'd complain about it, loudly and at length, but I'd know where I stood. A company that can't make 'off' work has no business offering it.

I'd offer you a switch to turn off my ranting too, but I've tested it and it does nothing.
