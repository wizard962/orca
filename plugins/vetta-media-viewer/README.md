# Vetta Media Viewer

Install this directory in Orca desktop (1.4.248 or newer, isolated frames enabled).
Enable the plugin and choose **Vetta Media** from the editor view selector.
The checked-in bundle works offline with no worker privileges or filesystem access.
Orca supplies the entire read-only preview through its document bridge (64 MiB maximum).
Files refused by the host cannot reach the preview.

Drag or zoom images, loop audio and video, or inspect an audio waveform. Codec support depends on Chromium. Audio waveform decoding is limited to short clips. Use the native player above 48 MiB.

To rebuild from this checkout with Node 22.17+, run `npm ci` in `plugins/`,
then `npm run build` and `npm test` in this directory. Shared build tools and
source helpers stay outside the installable folder. Do not install node_modules here.
