# Promo videos

Ten vertical (1080×1920, 9:16) promo videos for Reels, TikTok, Shorts and Stories, in the site's sticker-club style with the example pet photos. Each ends on the same "Join the club, free / fetchmymatch.netlify.app" card.

| # | File | Length | Idea |
|---|---|---|---|
| 1 | `01-swipe-fetch-match.mp4` | 12s | Brand anthem: "Swipe. Fetch. Match.", a swipe deck, then "It's a match!" |
| 2 | `02-meet-the-club.mp4` | 13.6s | Roll call: Noodle, Olive, Tank and Pip, then "Who's next? Your pet." |
| 3 | `03-its-a-match.mp4` | 11.2s | Swipe right on Tank, a match, then "Say hi" opens a chat |
| 4 | `04-what-are-they-looking-for.mp4` | 13.4s | Playmates, lovers and walk buddies; matching on what each pet wants |
| 5 | `05-nearest-first.mp4` | 12s | Type a postcode and see pets nearest first; suburb only, never your address |
| 6 | `06-how-it-works.mp4` | 13.6s | Four steps: add your pet, swipe, match, chat and meet up |
| 7 | `07-email-stays-private.mp4` | 12s | "Who sees your email? Nobody." Chat inside the app, plus unmatch, block and report |
| 8 | `08-free-forever.mp4` | 11s | Swiping, matching, chat and photos are free: "$0. Free forever." |
| 9 | `09-every-pet-welcome.mp4` | 10.6s | Quick cuts: dogs, cats, rabbits, birds and the rest |
| 10 | `10-swipe-to-saturday.mp4` | 13s | A chat goes from swipe to a Saturday playdate in the park |

## Editing and re-rendering

- `promo.html` holds every animation. To preview one in a browser, open `promo.html?v=3`; it loops.
- `node render.cjs` renders all ten videos to `videos/`. `node render.cjs 3 7` renders only videos 3 and 7. You need Playwright (Chromium), ffmpeg and Python 3 with numpy.
- `music.py` generates the royalty-free music bed. Each video gets its own tempo and key.
- `preview.cjs` saves still frames, for example `node preview.cjs 3 1.5 5`.

"Sunny" is the name used in these videos for the site's hero dog photo. The other pets are the site's example pets.
