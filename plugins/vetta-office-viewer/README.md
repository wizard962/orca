# Vetta Office Viewer

Install this directory in Orca desktop (1.4.248 or newer, isolated frames enabled).
Enable the plugin and choose **Vetta Office** from the editor view selector.
The checked-in bundle works offline with no worker privileges or filesystem access.
Orca supplies the entire read-only preview through its document bridge (64 MiB maximum).
Files refused by the host cannot reach the preview.

Office files open by default. Select Vetta PDF for PDF files. Switch sheets or page through slides and PDF pages. Documents over 16 MiB require confirmation. Archives are limited to 20,000 entries, 64 MiB per entry and 256 MiB expanded. Embedded HTML and macros are disabled. Fonts, charts and complex layouts may differ from the original.

To rebuild from this checkout with Node 22.17+, run `npm ci` in `plugins/`,
then `npm run build` and `npm test` in this directory. Shared build tools and
source helpers stay outside the installable folder. Do not install node_modules here.
