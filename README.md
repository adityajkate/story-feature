# Client-side Story Feature

A responsive Instagram/WhatsApp-style story feature built with plain HTML, CSS, and JavaScript.

## Features

- Add stories through the plus button.
- Converts uploaded images to Base64 and stores them in `localStorage`.
- Resizes uploaded images to fit within **1080px × 1920px** before saving.
- Automatically removes expired stories after 24 hours.
- Horizontal story rail with responsive layout.
- Full-screen story viewer with one progress bar per story.
- Active story progress fills over 3 seconds and then advances automatically.
- Supports tap/click navigation, keyboard arrows, Esc close, and touch swipe.
- Press-and-hold on touch pauses the active story.
- Client-side only. No server and no build step required.

## How to run

Open `index.html` in any modern browser.

Because the project stores images in `localStorage`, very large or many images may hit the browser's storage quota. The app resizes and compresses images before storing them to reduce this risk.
