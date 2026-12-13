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

Keep your saved `.decal.json` files in Documents or another personal folder. Open them with **Open project**. The app keeps the encrypted key and reasoning preference under `%LOCALAPPDATA%\Decal Studio`. Panel positions stay in the same browser profile at the same local address. Updating leaves those locations alone.

## Connect to OpenAI

Open **Settings**, enter your OpenAI API key and choose **Save settings**. You can reopen Settings and use **Test connection** to check model access without sending a picture. Windows encrypts the saved key for your account. Projects never include the key. To replace or remove it, use Settings.

Decal Studio uses GPT-6.1 Terra for all analysis and rebuilding, including batches. Older model preferences are ignored. Under **Reasoning**, choose **Low**, **Medium** (default) or **High**. Click **Save settings** to apply your choice. Leave the key field blank to keep your saved key.

Each **Analyse decal** request sends the selected crop from the original picture to OpenAI. **Confirm & rebuild** sends that crop again with your reviewed design and lettering. API charges may apply to each request. The app requests `store: false` for both stages.

## Prepare a decal sheet

### 1. Crop & real size

Choose **Upload image** or drop an image into the workspace. Drag a crop and choose **Crop & continue**, or choose **Use full image**. Use **Crop picture** to recrop. Cropping resets measurements and selections. **Restore uncropped picture** restores the previous picture and its work.

Draw a rectangle around a known feature or choose **Use whole image as reference**. Enter the actual width or height in millimetres. **Apply measurement & continue** sets the scale for every decal and opens step 2. Changing the measurement updates existing decals.

### 2. Decal creation

Draw around each complete marking, including its letters and dashes. **Auto-detect** suggests regions. Both methods keep the original crop, including its background. Select a decal to review it in **Detail & rebuild**. Manually drawn decals start checked for printing. Detected candidates start unchecked.

Drag any corner or edge handle on a selected zone to resize it. This replaces the crop and clears its previous analysis and rebuilt artwork. The trash icon beside the zone deletes it. The trash icon beside the zoom controls deletes the whole selection. **Undo** restores the previous state.

In the list, **Shift-click** selects a range and **Ctrl-click** toggles individual rows. On the picture, use the selection arrow and drag a box around several regions. Shift adds to the selection and Ctrl toggles it. Use **Add selected to print**, **Remove from print**, or **Delete selected** to update the group in one step.

**Analyse selected** sends only the selected crops for analysis after you confirm the request count. Choose each decal to review its saved design and lettering. You can also enable automatic rebuilding in the same dialog. Each analysis or rebuild may incur API charges.

Use **Rebuild all decals** to process multiple regions. Check the count and estimated maximum requests before starting. The batch includes unchecked regions by default and skips existing artwork. You can limit it to checked decals or opt to replace existing rebuilds. The app uses saved or currently edited design details when available and accepts automatic analysis for the rest. Each new analysis and rebuild sends a crop to OpenAI and may incur charges. Cancelling keeps completed results. **Undo** reverses the batch. Review the results before printing.

#### Background processing

You can switch decals, draw new regions, change print settings or use other apps while analysis and rebuilding run. Keep the Decal Studio tab and local server open. Requests run one at a time. The left panel shows progress, queued work and any errors. Selecting another decal leaves the current request running. You can start another request on a different decal to add it to the queue. Batches skip decals already in the queue.

Use **Cancel** or **Cancel batch** in the left panel to stop the active job. To cancel a waiting job, select its decal and use the cancel button in **Detail & rebuild**. A batch applies its completed results together when it finishes or is cancelled. Requests already sent may still be billed. Resizing or deleting a decal discards its pending result. Replacing the source image or opening another project clears the queue. Saved projects contain applied results, so save again after processing finishes.

### 3. Print preparation

Check the decals to include and rebuild or uncheck any unfinished selections. Choose paper size, margin and film. Decals start at their calibrated positions. Select a decal to edit size, **Print X**, **Print Y** and copies. Extra copies start on separate sheets and can be moved independently.

Drag a decal to place it. Drag a box on the sheet to select several, Shift-click to add or Ctrl-click to toggle. Drag any selected decal to move the group. Use the wheel to zoom, the middle mouse button to pan and **Fit sheet** to reset the view. Zoom does not affect the printed size.

In the print preview, select one or more decals on the sheet and press **Ctrl+C** to copy them. Press **Ctrl+V** to paste on the current sheet. If the selection needs more space, the app adds a sheet. **Delete** removes the selected print copies and keeps the source artwork. These shortcuts also work in PDF Composer’s **Print** tab.

If decals fall outside the print area, choose **Pack outside decals**. Set the cutting gap and choose whether to allow 90° rotation. Packing keeps the other decals fixed, reserves space for the optional test square and adds sheets as needed. Oversized decals stay at their original size and must be adjusted or excluded before export. **Undo** reverses packing or a group move in one step.

**Export print PDF** saves all sheets. **Export HD PNG** saves the current sheet with a transparent background at 600 dpi, up to 100 megapixels. You can also save the current sheet as SVG. Print at **Actual size / 100%**, with **Fit to page disabled**. Check the 10 mm test square on plain paper before using decal film.

## Combine prepared PDFs

Open **PDF Composer** from the top toolbar. It runs locally and works independently of the current image project.

1. Choose **Import PDFs** or drop multiple PDFs into the composer. Newly imported decals start selected. Check each page in **Sources**. New Decal Studio PDFs carry exact decal boundaries. Older files use visual detection, which can miss marks, split lettering or combine neighbours. Use **Delete regions** and **Draw region** to correct the selection. Leave out unwanted labels and test squares.
2. Choose **Select all** or press **Ctrl+A** for every source decal. **Select PDF** and **Select page** limit selection to one file or page. Ctrl-click toggles, Shift-click selects a list range, and dragging a box selects several decals. The **Print** tab has its own selection of placed copies.
3. Set paper size, margin, cutting gap and copies. **Auto-arrange** in Sources adds the selection and packs all unlocked copies. **Add selected** keeps existing copies in place. **Keep source positions** starts a separate sheet for each source page and groups the selected decals at their original coordinates. To include an entire page with its margins, choose **Select whole page as one region**, match its paper dimensions, set the margin to zero and disable the extra test square.
4. In **Print**, drag to move, rotate, duplicate, group or lock copies. **Auto-arrange** here only repacks existing copies. To change quantities, select decals in **Sources**, enter the desired number and choose **Set total**. Use **Undo** or **Redo** to review changes.
5. **Export combined PDF** saves the occupied sheets as one PDF. Print at **Actual size / 100%**, disable **Fit to page** and measure the optional 10 mm square. If a decal cannot fit, adjust the paper or margins. The composer never shrinks the artwork.

**Save composition** embeds the original PDFs and layout in a separate `.composition.json` file. Use **Open composition** to resume. Returning to Studio keeps the composition until you reload or close the app.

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
