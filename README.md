# HandTrace ✦

Interactive AI-powered hand gesture drawing system. Draw, animate text, and create digital art using hand movements tracked via webcam.

## Demo

Open `index.html` with a local server (required for camera access):

```bash
python3 -m http.server 8080
# Then open http://localhost:8080
```

## Gestures

| Gesture | Action |
|---------|--------|
| ☝️ 1 finger | Draw / Write |
| ✌️ 2 fingers | Clear canvas |
| 🖐️ Open hand | Show animated text |
| 🤟 3 fingers | Random pen color |

## Features

- Hand tracking via MediaPipe (Google)
- Smooth stroke rendering with glow effects
- Particle burst effects on stroke end
- Animated handwriting text display
- Undo / Redo (up to 50 actions)
- Adjustable brush size (2px – 40px)
- HiDPI / Retina display support
- Save artwork as PNG
- Dark theme with gold accent
- Mobile responsive layout
- Custom cursor with glow

## Tech Stack

- [MediaPipe Hands](https://google.github.io/mediapipe/solutions/hands)
- Vanilla JS (no framework)
- Canvas API
- CSS3 with custom properties

## Browser Support

Chrome, Edge, Firefox (desktop). Requires webcam access.

## License

MIT
