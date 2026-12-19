---
title: 'Introducing GuildFM: office music, radio and jukebox'
description: 'GuildFM gives the office its own radio station: requests, votes, AI DJs, jingles and a touchscreen jukebox. A playlist wasn''t excessive enough.'
pubDate: 2026-12-19
category: dev
tags:
  - GuildFM
  - Music
  - Sonos
  - AI
cover: ./cover.webp
coverAlt: A miniature wooden jukebox containing a microphone, headphones and vinyl records, beside an oversized slice of cake.
share:
  linkedin: |-
    Office music should involve more choice than deciding whether to put your headphones on.

    GuildFM gives listeners shared song requests and voting, then builds a radio station around them: AI DJs, shout-outs, jingles, talk shows and a daily line-up. There’s a physical touchscreen jukebox too, because apparently the browser wasn’t enough.

    A non-technical tour of Keith’s music player, following one Fleetwood Mac request through a rather elaborate approach to background music.

    #GuildFM #OfficeMusic #Sonos #AI
  x: GuildFM turns shared office music into a radio station, with requests, voting, AI DJs, jingles and a touchscreen jukebox. A tour of what happens when ‘put some music on’ becomes an entire project.
  bluesky: 'Requests, votes, AI DJs and a physical jukebox: GuildFM gives the office its own radio station. A tour of a thoroughly disproportionate response to ‘put some music on’.'
  threads: Imagine requesting Fleetwood Mac, getting a DJ introduction, and giving the afternoon show its own jingle. GuildFM combines shared requests and voting with office radio, a daily line-up and a physical touchscreen jukebox. Background music with rather more production than strictly necessary.
  mastodon: |-
    GuildFM gives listeners shared requests and voting, with AI DJs, shout-outs, jingles and a daily line-up around the music. A touchscreen kiosk provides another way to choose a song. This non-technical tour follows one Fleetwood Mac request through a thoroughly elaborate approach to background music.

    #GuildFM #OfficeMusic #Sonos #AI
  facebook: GuildFM gives the office its own radio station, with requests, voting, AI DJs, jingles and a touchscreen jukebox. A tour of Keith’s rather elaborate interpretation of ‘put some music on’.
---

Imagine Friday afternoon: Friday Feeling is on, Guildbert is presenting, and we fancy Fleetwood Mac’s *Dreams*. We should be able to request it ourselves, rather than spend the afternoon listening to whatever one person chose. Office music is much better when everyone gets a say.

  That’s the idea behind [GuildFM](https://github.com/keithvassallomt/guildfm), the office music player I made. You choose music through a browser or a physical touchscreen kiosk, and it plays through Sonos speakers. Requests and voting make it shared; DJs, jingles and a daily line-up turn it into the office’s own radio station. I love that combination, although I appear to have taken ‘background music’ as a suggestion rather than a limit.

We’ll borrow the project’s demonstration songs and stations for our imaginary Friday. Here’s what we can do with them.

## Adding songs to the play queue

We want *Dreams*, so we search for the song or Fleetwood Mac and add the result. It joins the shared queue, where everyone can see what’s waiting. Our contribution to the afternoon is now public, along with our entirely reasonable confidence in our own music taste.

![The Queue page in GuildFM, showing the shared music queue.](./queue-user-desktop-jef0.webp "The demonstration queue puts requests, votes and the locked Up next track in one view.")

**Listener requests take priority over the background selection.** Friday Feeling supplies music when requests run out, but having a station on doesn’t stop us choosing something specific. The same applies when an ordinary playlist is providing the background music.

There’s a limit on each person’s waiting requests, which prevents ‘one more song’ becoming our complete musical autobiography. A song already in the queue can’t be added again, either. If someone has beaten us to *Dreams*, we can support their request instead.

## Voting on songs

The demonstration queue gives *Dreams* a score of +4. Thumbs up add to a request’s score, thumbs down subtract from it, and waiting requests are ranked by that score. Apparently everyone else gets an opinion too. A troubling development for those of us with such excellent taste.

When scores are equal, people’s requests take turns. Adding a batch doesn’t give one person every place ahead of somebody else’s first choice. A waiting request can also be removed if it reaches the configured downvote threshold.

There are two sensible limits to this democracy:

- Downvoting a song already playing won’t cut it off.
- The padlocked **Up next** track is already committed to the speakers, so voting won’t rearrange it.

So *Dreams* can move up the waiting queue, but it won’t displace that locked track. Popular choices also feed into Best Voted, a playlist that collects sufficiently upvoted songs. We get an office-favourites collection without someone having to maintain it by hand, including the favourites we’re inexplicably wrong about.

## AI radio stations with DJs

Once our requests have played, Friday Feeling carries on. Its demonstration brief is disco, funk and feel-good pop, presented by Guildbert. That’s how a station starts: describe the styles, era and mood you want, along with anything you’d rather avoid.

![The Radio page in GuildFM, showing AI radio stations.](./radio-curator-desktop-w15s.webp "The demonstration stations include music-only listening, DJ-led music and a talk show.")

GuildFM finds existing songs on Spotify to fit that description. *Dreams* is still Fleetwood Mac’s recording. The AI chooses music and generates the presentation around it, rather than producing an imitation Fleetwood Mac track and hoping nobody notices.

Adding a DJ gives the station a presenter with a name, personality and voice of your choosing. They can introduce tracks, add trivia and acknowledge listener requests. Optional weather, time-of-day and music-news context gives them more to work with than a succession of song titles.

Crucially, the DJ speaks **between songs**, not over them. We asked to hear *Dreams*, after all, not Guildbert’s commentary track for it.

For anyone who considers one presenter insufficient, there are talk shows. The Lunch Break demonstration pairs Guildbert with Debbie, whilst shows can have two or more AI hosts with different personalities and relationships. They can banter, interrupt each other and have recurring features, drawing on configured news, weather or football material. You choose the balance of talking and music.

I particularly like being able to give different shows their own character. Friday Feeling and Morning Coffee don’t have to be the same collection of songs with different names above them.

Of course, sometimes you just want the music, so DJ frequency is adjustable. Choose occasional links, a music-only station or a normal playlist. Having built myself a radio station, I have at least included a way to hear less of it.

## Chatting with the DJs and shout-outs

We can also ask Guildbert for *Dreams* directly. When an admin enables DJ chat and chooses who can use it, listeners can talk to the presenter, request songs or ask what played earlier. An AI chat box where the task is choosing music rather than rewriting an email is already an improvement.

Chat requests go into the same shared queue, with the same limits. Being on speaking terms with Guildbert doesn’t buy us preferential treatment.

![A chat with Guildbert in GuildFM.](./chat-user-desktop-b9aj.webp "This staged conversation includes a request for livelier music and a cake notice ready to send for approval.")

For our Friday afternoon, we could send a birthday shout-out as well. Accepted listener messages go into the next DJ link, in the presenter’s own words, with the sender named. They pass through content checks rather than admin approval, and admins can switch listener messages off.

If you’d rather keep your name off a song request, there’s **Announce my requests**. Turn it off and spoken acknowledgements omit your name, whilst the ordinary queue shows Anonymous. Admins can still see who requested it; birthday messages remain attributed.

Listeners can collectively ask for livelier or calmer music, temporarily nudging the station within its style. That’s separate from voting on individual songs.

A cake notice takes a different route: an ordinary listener can ask the DJ to draft an announcement, but an admin approves it before broadcast. We’ll get to the cake’s publicity arrangements shortly.

## AI-generated jingles for radio shows

Friday Feeling has its music and presenter. Naturally, it also needs a jingle. A sung identity for an afternoon at work is gloriously unnecessary, which is precisely why I like having it.

The generator takes a description of the sound you want, the instruments and any optional sung words. You can hear the resulting candidates privately on your own device before deciding what belongs on the station. The office doesn’t have to participate in every stage of our artistic development.

Keep a candidate, turn it down or try again. Producing something with AI doesn’t oblige us to use the first result, and I much prefer being able to choose what actually goes on air.

![Keeping or turning down jingles in GuildFM's jingle generator.](./generator-review-curator-desktop-lmes.webp "Friday Feeling's demonstration candidates have individual previews and Keep, Turn down and Try again controls.")

Generation uses ElevenLabs and paid credits. You can also upload existing jingles, give stations their own short musical idents or turn jingles off. With a presenter and its own sound between songs, Friday Feeling becomes a recognisable show rather than just another playlist title.

## The line-up

Friday Feeling suits the afternoon, but it doesn’t need to provide the entire day’s music. A line-up puts shows and ordinary playlists into scheduled slots. Yes, I’ve reached the point of giving background music a broadcasting schedule.

The demonstration Fridays line-up has:

- Morning Coffee for an easy start.
- Office Classics later in the morning.
- Friday Feeling in the afternoon.

![The line-up editor in GuildFM, laying out shows and playlists across the day.](./lineup-editor-curator-desktop-9ope.webp "The separate Office Day demonstration mixes Morning Coffee, Xennials' Delight, lunchtime music and Deep Focus.")

GuildFM handles the changes automatically, at the first song boundary after the scheduled time. It doesn’t abruptly cut a track off because the clock has moved on. Listener requests still take priority, so a timetable doesn’t remove everyone else’s say.

That arrangement brings the whole idea together for me. DJ-led shows, music-only stations and playlists can share a day, without someone having to remember to change the selection. Our *Dreams* request fits into Friday Feeling, and Friday Feeling fits into something larger.

I appear to have made myself a programme controller. At least I don’t have to be present for the handovers.

## The kiosk

Now let’s make that same *Dreams* request another way: whilst walking past the physical touchscreen kiosk. Not a second request, before anyone starts getting ideas about our Fleetwood Mac allocation.

The kiosk has its own upright, touch-first interface rather than simply displaying the ordinary website:

![GuildFM Physical Kiosk](./pxl-20261215-115555225-xyw8.webp)

- The current song appears as a spinning record, with the DJ’s face shown whilst they’re speaking.
- Waiting songs form a wall of album covers, with voting controls.
- A touchscreen keyboard handles song and artist searches.
- A QR code takes you to the phone interface.

People walking past don’t need their own phone or a personal account. The kiosk stays signed in with its own dedicated account, with bounded requests and votes so it can’t take over the afternoon’s queue.

Its requests take turns like those from one person, alongside everyone using the browser. It’s another entrance to the same shared music, not a separate player.

I really like the physical side of this. Choosing a song at a jukebox has an appeal that opening another tab doesn’t. Having made the software, I clearly needed to build a thing to stand in front of as well.

## Announcements

Our imaginary afternoon now includes cake in the kitchen. Fortunately, we’ve spent the preceding sections establishing an entirely appropriate amount of broadcasting equipment for this news.

An admin can type a spoken announcement, preview it on their own device and choose all rooms or selected rooms. It can play once or repeat on a schedule, which is useful for ordinary recurring notices too.

![Writing the message and picking rooms for a GuildFM announcement.](./announcement-message-admin-desktop-tuvj.webp "The announcement editor lets an admin choose which rooms hear a notice.")

For the cake, we have two choices:

- Wait until the song finishes, then play the announcement.
- Lower the music and speak over it.

Direct announcements use the configured announcement voice. The chat route we saw earlier is different: a listener asks the DJ to prepare a notice, then an admin approves it. The on-air DJ reads that approved notice after the song, or the announcement voice reads it if there’s no DJ.

Scheduled announcements follow GuildFM’s playback hours. For our afternoon, the decision is simply which rooms need to know and whether cake can wait until Fleetwood Mac have finished. I’m pleased to have provided controls proportionate to the seriousness of the situation.

## More than another shared playlist

GuildFM is a much more enjoyable approach to shared music than leaving one person in charge of a playlist. We can request *Dreams*, vote on what follows and choose between a browser and a physical jukebox. Around that, there’s a show with a presenter, jingles and a place in the day’s line-up. That’s the combination I love.

If that sort of shared listening interests you, explore the [GuildFM repository](https://github.com/keithvassallomt/guildfm) and its [illustrated help topics](https://github.com/keithvassallomt/guildfm/tree/main/web/src/help/topics). They show the project beyond our Friday afternoon, without requiring this tour to become an installation manual.

Apparently I can’t put a song on without planning the rest of the broadcasting day.
