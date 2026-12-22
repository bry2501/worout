# Today's workout

A phone-first web app for following the 13-week P90X Classic schedule without playing the videos.

- **Today** opens straight on the current day's moves, in order, with the time or reps for each.
- Tap a move for a 6-second reminder clip, a short how-to, a countdown timer, and rep/weight fields that show last time's numbers.
- **Warm-up & Abs** holds the one shared warm-up, Ab Ripper X and the cool down, so they aren't repeated in every workout.
- Strength moves suggest reps and weight: a starting guess first, then up, hold or down from what you logged. Goal, level and lb/kg are set in Plan.
- **Plan** lists all 13 weeks. The current day only moves on when you finish it, so missed days don't get lost.

Plain HTML, CSS and JavaScript; nothing to install.

## Files

| File | What it is |
| --- | --- |
| `tools/program.txt` | Every workout's moves, times, reps and clip positions. Edit this one. |
| `tools/howto.txt` | The how-to text for each move, and a summary of each workout. |
| `tools/targets.txt` | Which starting weight or rep target each logged move uses. |
| `tools/build.py` | Turns it into `program.js`, and cuts the clips. |
| `app.js`, `app.css`, `index.html` | The app. The weekly schedule is at the top of `app.js`. |

## Clips

The clips are not in this repository, because they come from copyrighted videos. Make them from your own copies (needs `ffmpeg`):

```bash
python3 tools/build.py --videos /path/to/your/videos
```

Then run it locally:

```bash
python3 -m http.server 8000
```

Progress is saved in the browser. When the app is published as a Claude artifact, it also syncs to your account.
