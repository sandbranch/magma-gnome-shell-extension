# The website's loop

`loop.js` is the music the website's live visualiser plays: sixteen bars at
112 beats a minute in A minor, made from Web Audio oscillators and noise, so
there is no recording and no licence to carry. The same loop played in the
nested shell for the screen recordings.

Rendering it takes the browser minutes (the echo's feedback loop is slow to
render offline), so the page ships it encoded. To change it, edit `loop.js`,
then serve the repository and open this folder's `render.html`:

```sh
python3 -m http.server 8000
# open http://localhost:8000/tools/loop/render.html, wait for loop.wav
ffmpeg -i loop.wav -c:a libmp3lame -b:a 128k docs/assets/media/loop.mp3
```
