# Decal Studio

Decal Studio lets you select markings from a photo or scan, rebuild them as vector artwork with an OpenAI model, and print them at a measured size. Selection, measurement, layout and export run locally. Analysis and rebuilding need internet access and an OpenAI API key.

Designed for desktop use with a current version of Chrome or Microsoft Edge on Windows. Use a browser window at least 1000 pixels wide. The numbered tabs switch between steps. Tools are docked beside the canvas. Close **Detail & rebuild** for more room and select a decal to reopen it. Roll the mouse wheel over the picture to zoom around the cursor (10–1600%). Use the hand tool or hold the middle mouse button to pan.

## Start on Windows

Install [Node.js 22.12 or newer](https://nodejs.org/) with npm and [Git for Windows](https://git-scm.com/download/win). Create an empty folder where you want Decal Studio, save [Install-Decal-Studio.bat](https://github.com/adenek/Adam_Maquette/releases/download/v1.0.0/Install-Decal-Studio.bat) there and double-click it. The app installs directly alongside the batch file and starts automatically. No GitHub account or sign-in is required.

To move the app, close it and run the installer in a new folder. After a successful build, it sends clean previous installations to the Recycle Bin. It checks the original `%USERPROFILE%\Decal Studio` location and folders recorded by this installer. It keeps folders with local edits, saved projects or other extra files and prints their paths. Your settings stay in `%LOCALAPPDATA%\Decal Studio`.

On later visits, double-click **launch.bat** in that folder. It installs missing dependencies, builds the app, starts the local server, and opens your browser at **http://127.0.0.1:4317**. The first dependency installation needs internet access. Keep its console open while using the app and press **Ctrl+C** to stop it.

Double-click **debug.bat** for development. It opens the live editor at **http://127.0.0.1:5173**, reloads source changes, and enables the backend Node debugger at **127.0.0.1:9229**. Browser developer tools (**F12**) show frontend errors; the console shows server errors. Stop the production launcher before starting debug mode because both use API port 4317.

## Update from GitHub

Use **Settings → Update from GitHub** in the app opened by **launch.bat**. If a newer version is available, choose **Install update**. Save any open work and settings before restarting. Stop the console with **Ctrl+C** and run **launch.bat** again to build and start the new version.

The installer creates a Git checkout of the public `main` branch. You can also use `git clone https://github.com/adenek/Adam_Maquette.git`. A GitHub source ZIP lacks the Git history needed for updates. The updater downloads anonymously, only fast-forwards a clean checkout and never pushes changes.

The app keeps projects, the encrypted key and the reasoning preference under `%LOCALAPPDATA%\Decal Studio`. Panel positions stay in the same browser profile at the same local address. Updating leaves those locations alone.

## Save and reopen projects

Choose **Save**, enter a project name and select **Save locally**. Later saves update that project in `%LOCALAPPDATA%\Decal Studio\Projects`. A dot beside the project name indicates unsaved changes. Choose **Open project** (or **Open** in the editor) to reopen a saved project from any browser on this computer under the same Windows account.

Choose **New project** to select a different image. Confirm the crop or use the full image to start with a fresh measurement, decal list and print settings. Cancelling the image picker or crop keeps the current project open.

Choose **Save As** beside **Save** to save your current work under a new name. The original stays unchanged and later saves update the new project.

To rename a saved file, choose **Open project** (or **Open**), then **Rename** beside the project. Enter a new name and select **Rename**. Any unsaved edits stay in the editor until you choose **Save**.

In the **Open** menu, **Download JSON** makes a portable backup of your current work. Use **Import JSON** to open an existing `.decal.json` file, then choose **Save** to keep a local copy.

## Connect to OpenAI

Open **Settings** and paste your OpenAI API key. The first key saves automatically. If you type it, press **Enter** or leave the field to finish. Windows encrypts the key for your account. All browsers using Decal Studio on this computer under that account share the key across projects and restarts. Project files never include it.

Choose **Test connection** to check the saved key without sending a picture. To change it, enter a new key and choose **Test & replace key**. If the check fails, the previous key stays saved. You can also use **Save settings** to replace it without testing. **Remove saved key** removes it for all browsers and projects.

Decal Studio uses GPT-6.1 Terra for all analysis and rebuilding, including batches. Older model preferences are ignored. Under **Reasoning**, choose **Low**, **Medium** (default) or **High**. Click **Save settings** to apply your choice. Leave the key field blank to keep your saved key.

Each **Analyse decal** request sends the selected crop and any reference images attached to that decal to OpenAI. **Confirm & rebuild** sends those images with your reviewed design and lettering. API charges may apply to each request. The app requests `store: false` for both stages.

## Prepare a decal sheet

### Image setup

The dark setup screen shows the source image on the left and its controls on the right. Choose **Upload image** or drop an image into the workspace. Choose **Use full image** or drag a crop and choose **Crop & continue**. Use **Crop** beside the filename to recrop. Cropping resets measurements and selections. **Restore uncropped picture** restores the previous picture and its work.

Choose **Draw area** and drag a rectangle around a known feature, or choose **Whole image**. Enter the actual width or height in millimetres. The guides around the image show the calculated print size. **Continue to decals** sets the scale for every decal and opens the light editor. Projects with a saved measurement skip setup.

To adjust the scale later, choose **Image setup** in the header. **Apply changes** updates existing decals and returns to the tab you were using. **Cancel** discards measurement edits.

### 1. Decal creation

Draw around each complete marking, including its letters and dashes. **Auto-detect** suggests regions. Both methods keep the original crop, including its background. Select a decal to review it in **Detail & rebuild**. Manually drawn decals start checked for printing. Detected candidates start unchecked.

Drag any corner or edge handle on a selected zone to resize it. This replaces the crop and clears its previous analysis and rebuilt artwork. The trash icon beside the zone deletes it. The trash icon beside the zoom controls deletes the whole selection. **Undo** restores the previous state.

In the list, **Shift-click** selects a range and **Ctrl-click** toggles individual rows. On the picture, use the selection arrow and drag a box around several regions. Shift adds to the selection and Ctrl toggles it. Use **Add selected to print**, **Remove from print**, or **Delete selected** to update the group in one step.

**Analyse selected** sends the selected crops and their attached references for analysis after you confirm the request count. Choose each decal to review its saved design and lettering. You can also enable automatic rebuilding in the same dialog. Each analysis or rebuild may incur API charges.

Use **Rebuild all decals** to process multiple regions. Check the count and estimated maximum requests before starting. The batch includes unchecked regions by default and skips existing artwork. You can limit it to checked decals or opt to replace existing rebuilds. The app uses saved or currently edited design details when available and accepts automatic analysis for the rest. Each request sends one crop and its attached references to OpenAI and may incur charges. Cancelling keeps completed results. **Undo** reverses the batch. Review the results before printing.

#### Image references

Select a decal. In **Detail & rebuild → Image references**, choose **Add images** or drop up to four PNG, JPEG, WebP or BMP photos of the marking on the real object into the dashed area. A close-up helps with fine lines and small lettering. For a curved surface, try photos from different angles so each part is clear in at least one view. Click a thumbnail to compare it with the original crop. Use **×** to remove a reference.

The model looks for the same marking in each photo and uses it to clarify details in the original crop. It is instructed to keep the decal flat, preserve the original layout and colours, and leave out perspective distortion, surface curvature, reflections, wear and nearby markings. Your confirmed lettering takes priority.

Adding or removing photos leaves existing artwork and review fields intact. Choose **Analyse again** to refresh the reading, or **Confirm & rebuild** to use the current references with your corrections.

The app stores resized copies in the project and sends them only when you analyse or rebuild that decal. References never appear on the print sheet or in SVG, PNG or PDF exports. Large images are reduced to at most 1,536 pixels on the longest side and 3 MB per embedded image. The project size limit is 80 MB.

#### Decal color

Select one decal in **Detail & rebuild** or **Print preparation**. Under **Decal color**, click the color picker, enter a six-digit hex value, or use the eyedropper to sample the screen in supported browsers. You can also choose a color before rebuilding.

For multicolor artwork, choose **All** or select one original color to change. A split swatch shows the original and new colors. **Reset** restores all original colors. Changes apply to every copy and carry through to saved projects and SVG, PNG and PDF exports. The source picture stays unchanged.

#### Background processing

You can switch decals, draw new regions, change print settings or use other apps while analysis and rebuilding run. Keep the Decal Studio tab and local server open. Requests run one at a time. The left panel shows progress, queued work and any errors. Selecting another decal leaves the current request running. You can start another request on a different decal to add it to the queue. Batches skip decals already in the queue.

Use **Cancel** or **Cancel batch** in the left panel to stop the active job. To cancel a waiting job, select its decal and use the cancel button in **Detail & rebuild**. A batch applies its completed results together when it finishes or is cancelled. Requests already sent may still be billed. Resizing or deleting a decal discards its pending result. Replacing the source image or opening another project clears the queue. Saved projects contain applied results, so save again after processing finishes.

### 2. Print preparation

Check the decals to include and rebuild or uncheck any unfinished selections. Choose paper size, margin and film. Decals start at their calibrated positions. Select a decal to edit size, **Print X**, **Print Y** and copies. Extra copies start on separate sheets and can be moved independently.

Drag a decal to place it. Drag a box on the sheet to select several, Shift-click to add or Ctrl-click to toggle. Drag any selected decal to move the group. Use the wheel to zoom, the middle mouse button to pan and **Fit sheet** to reset the view. Zoom does not affect the printed size.

In the print preview, select one or more decals on the sheet and press **Ctrl+C** to copy them. Press **Ctrl+V** to paste on the current sheet. If the selection needs more space, the app adds a sheet. **Delete** removes the selected print copies and keeps the source artwork. These shortcuts also work in PDF Composer’s **Print** tab.

Set the cutting gap and choose whether to allow 90° rotation. In **Paper & export**, turn on **Auto-repack on changes** to fit copies together as you change the decals, quantities, paper or spacing. Turn it off or drag a decal to keep the packed positions and resume manual placement. **Repack all** rearranges the sheet once. If a copy cannot fit, adjust the settings before exporting.

To pack just part of a sheet, select two or more decals in the print preview and choose **Repack selection**. The dashed outline shows the area the app tries first. If more space is needed, it looks just beyond the outline on the same sheet. Other decals stay fixed. If the selection cannot fit, the layout stays unchanged. This switches off automatic repacking.

New projects start in **Free placement** so you can drag decals without snapping back. The app still checks their rectangular bounds, including transparent edges. Overlap and cutting-gap warnings allow export in this mode, so check the preview before printing. Margins and the test-square space still apply. With **Free placement** off, spacing conflicts block export. A gap of zero allows edges to touch.

To keep placed decals fixed, choose **Pack outside decals** when decals fall outside the print area. Both options preserve printed sizes, reserve space for the optional test square and add sheets as needed. **Undo** reverses packing or a group move in one step.

**Export print PDF** saves all sheets. **Export HD PNG** saves the current sheet with a transparent background at 600 dpi, up to 100 megapixels. You can also save the current sheet as SVG. Print at **Actual size / 100%**, with **Fit to page disabled**. Check the 10 mm test square on plain paper before using decal film.

## Combine prepared PDFs

Open **PDF Composer** from the top toolbar. It runs locally and works independently of the current image project.

1. Choose **Import PDFs** or drop multiple PDFs into the composer. Newly imported decals start selected. Check each page in **Sources**. New Decal Studio PDFs carry exact decal boundaries. Older files use visual detection, which can miss marks, split lettering or combine neighbours. Use **Delete regions** and **Draw region** to correct the selection. Leave out unwanted labels and test squares.
2. Choose **Select all** or press **Ctrl+A** for every source decal. **Select PDF** and **Select page** limit selection to one file or page. Ctrl-click toggles, Shift-click selects a list range, and dragging a box selects several decals. The **Print** tab has its own selection of placed copies.
3. Set paper size, margin, cutting gap and copies. New compositions start in **Free placement**. Use **Add selected** to keep existing copies in place or **Auto-arrange** to add the selection and pack all unlocked copies. Turn on **Auto-repack on changes** to repack unlocked decals when paper, spacing or quantities change.
4. In **Print**, **Auto-arrange** repacks existing copies without adding any. Lock decals to keep their positions. Groups move as a unit, so use **Ungroup** to pack their members separately. To change quantities, select decals in **Sources**, enter the desired number and choose **Set total**. **Undo** reverses an edit and its resulting repack together.
5. **Export combined PDF** saves the occupied sheets as one PDF. Print at **Actual size / 100%**, disable **Fit to page** and measure the optional 10 mm square. If a decal cannot fit, adjust the paper or margins. The composer never shrinks the artwork.

**Repack selection** and **Free placement** work in **Print** for one PDF or several combined PDFs. Repacking affects only the selected unlocked decals on the current sheet. A group counts as one decal.

**Keep source positions** turns off auto-repacking and groups decals at their original coordinates on a separate sheet per source page. To include an entire page with its margins, choose **Select whole page as one region**, match its paper dimensions, set the margin to zero and disable the extra test square.

**Save composition** embeds the original PDFs and layout in a separate `.composition.json` file. Use **Open composition** to resume. Older compositions open with automatic repacking off. Returning to Studio keeps the composition until you reload or close the app.

Use unlocked PDFs with the artwork in the page content. Annotations and form widgets are excluded. Export clips the original page artwork, so content outside a selected region can still exist in the file. Do not rely on cropping to remove confidential information. The composer accepts up to 100 source pages and 100 MB of PDFs, with up to 2,000 printed copies across 100 sheets.

## Rebuild a decal

1. Leave a small margin around the entire marking and choose **Analyse decal**. The app uses the original crop.
2. Check **Design details** and **Confirm lettering**. Analysis includes small labels beside the artwork. Correct uncertain characters and remove any unwanted labels. Select **No lettering** to omit all text. If no text was detected, type directly in the empty lettering field to add it. Both types of artwork wait for your confirmation.
3. Choose **Confirm & rebuild**. The model draws graphics, dashes and letter shapes as vector paths. It uses the original lettering as a visual reference without requiring an installed font or local OCR.
4. The rebuilt artwork applies automatically. Compare it with the original and check small characters, white borders and transparent holes. Use **Undo** to restore the previous artwork, or edit the details and rebuild again. The decal retains its position, size, copies and print inclusion. Save the project to keep the artwork and reviewed text.

The cyan backing, film colour and preview checkerboard are omitted from rebuilt artwork in SVG and PDF. Even on **White** film the page itself stays unpainted. White artwork remains white ink in the file. The optional calibration square still prints when enabled.

## Printing limits

Most home printers do not print white. White artwork is transparent on clear decal film; white decal paper supplies the white but needs careful trimming. Use paper made for your printer type and follow the paper manufacturer's sealing instructions.

Small markings can be ambiguous. A reconstruction may guess a shape or misdraw a character even when you have corrected its spelling. Inspect the preview before printing.

## Commands

```text
npm install       Install dependencies
npm run dev       Run the editor and API with live reload
npm run debug     Run with live reload and the Node inspector
npm run build     Build the frontend
npm start         Run the built app on port 4317
npm test          Run automated checks
```

The app listens on the loopback interface. Keep source images and exported files in folders you control. The supplied example is a local reference provided for this project.
