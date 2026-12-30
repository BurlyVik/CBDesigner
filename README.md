# Cuttingboard Designer

A static HTML5 app with no build step or backend.

## GitHub Pages

1. Unzip the package and upload its contents to your repository. Keep `index.html` and the other site files together in the publishing folder.
2. In **Settings → Pages**, choose **Deploy from a branch** and select the branch and folder containing `index.html`.
3. Open the Pages URL.

You can also open `index.html` directly in a modern browser. Edit faces in the left pane, select prisms in the right pane, and use **Export PDF** or **Save .cbm** to download files. WebGL accelerates the viewport when available, with a Canvas fallback. Work stays in the browser until you download it.

Use **Theme** to switch between Light, Dark, and Wintergreen. With **Knife** selected, right-drag across a slice to remove it.

The `.cbm` file stores dimensions in millimeters and records the chosen display unit separately. Reopen a saved project with **Load .cbm** in Project setup.
