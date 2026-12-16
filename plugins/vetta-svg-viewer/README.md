# Vetta SVG Viewer

Install this directory in Orca desktop (1.4.248 or newer, isolated frames enabled).
Enable the plugin and choose **Vetta SVG** from the editor view selector.
The checked-in bundle works offline with no worker privileges or filesystem access.
Orca supplies the entire read-only preview through its document bridge (64 MiB maximum).
Files refused by the host cannot reach the preview.

Zoom, toggle the checkerboard or inspect the original SVG source. Scripts, links, animations and embedded styles are omitted from the image.

To rebuild from this checkout with Node 22.17+, run `npm ci` in `plugins/`,
then `npm run build` and `npm test` in this directory. Shared build tools and
source helpers stay outside the installable folder. Do not install node_modules here.
