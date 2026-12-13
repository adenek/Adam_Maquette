# Decal Studio

Decal Studio lets you select markings from a photo or scan, rebuild them as vector artwork with GPT-6.3 Astra, and print them at a measured size. Selection, measurement, layout and export run locally. Analysis and rebuilding need internet access and an OpenAI API key.

Designed for desktop use with a current version of Chrome or Microsoft Edge on Windows. Use a browser window at least 1000 pixels wide. The numbered tabs switch between steps. Tools are docked beside the canvas. Close **Detail & rebuild** for more room and select a decal to reopen it. Roll the mouse wheel over the picture to zoom around the cursor (10–1600%). Use the hand tool or hold the middle mouse button to pan.

## Start on Windows

Install [Node.js 22.12 or newer](https://nodejs.org/) with npm and [Git for Windows](https://git-scm.com/download/win). Download and run [Install-Decal-Studio.bat](https://github.com/adenek/Adam_Maquette/releases/download/v1.0.0/Install-Decal-Studio.bat) once. It creates `%USERPROFILE%\Decal Studio` and starts the app. No GitHub account or sign-in is required.

On later visits, double-click **launch.bat** in that folder. It installs missing dependencies, builds the app, starts the local server, and opens your browser at **http://127.0.0.1:4317**. The first dependency installation needs internet access. Keep its console open while using the app and press **Ctrl+C** to stop it.

Double-click **debug.bat** for development. It opens the live editor at **http://127.0.0.1:5173**, reloads source changes, and enables the backend Node debugger at **127.0.0.1:9229**. Browser developer tools (**F12**) show frontend errors; the console shows server errors. Stop the production launcher before starting debug mode because both use API port 4317.

## Update from GitHub

Use **Settings → Update from GitHub** in the app opened by **launch.bat**. If a newer version is available, choose **Install update**. Save any open work and settings before restarting. Stop the console with **Ctrl+C** and run **launch.bat** again to build and start the new version.

The installer creates a Git checkout of the public `main` branch. You can also use `git clone https://github.com/adenek/Adam_Maquette.git`. A GitHub source ZIP lacks the Git history needed for updates. The updater downloads anonymously, only fast-forwards a clean checkout and never pushes changes.

Keep your saved `.decal.json` files in Documents or another personal folder. Open them with **Open project**. The app keeps the encrypted key and reasoning preference under `%LOCALAPPDATA%\Decal Studio`. Panel positions stay in the same browser profile at the same local address. Updating leaves those locations alone.

## Connect to OpenAI

Open **Settings**, enter your OpenAI API key and choose **Save settings**. You can reopen Settings and use **Test connection** to check model access without sending a picture. Windows encrypts the saved key for your account. Projects never include the key. To replace or remove it, use Settings.

Under **Reasoning**, choose **Low**, **Medium** (default) or **High** for GPT-6.3 Astra. Click **Save settings** to apply that choice to subsequent analysis and rebuild requests. Leave the key field blank to keep your saved key.

Each **Analyse decal** request sends the selected crop from the original picture to OpenAI. **Confirm & rebuild** sends that crop again with your reviewed design and lettering. API charges may apply to each request. The app requests `store: false` for both stages.

## Prepare a decal sheet

### 1. Crop & real size

Choose **Upload image** or drop an image into the workspace. Drag a crop and choose **Crop & continue**, or choose **Use full image**. Use **Crop picture** to recrop. Cropping resets measurements and selections. **Restore uncropped picture** restores the previous picture and its work.

Draw a rectangle around a known feature or choose **Use whole image as reference**. Enter the actual width or height in millimetres. **Apply measurement & continue** sets the scale for every decal and opens step 2. Changing the measurement updates existing decals.

### 2. Decal creation

Draw around each complete marking, including its letters and dashes. **Auto-detect** suggests regions. Both methods keep the original crop, including its background. Select a decal to review it in **Detail & rebuild**. Manually drawn decals start checked for printing. Detected candidates start unchecked.

Use **Rebuild all decals** to process multiple regions. Check the count and estimated maximum requests before starting. The batch includes unchecked regions by default and skips existing artwork. You can limit it to checked decals or opt to replace existing rebuilds. The app uses saved or currently edited design details when available and accepts automatic analysis for the rest. Each new analysis and rebuild sends a crop to OpenAI and may incur charges. Cancelling keeps completed results. **Undo** reverses the batch. Review the results before printing.

### 3. Print preparation

Check the decals to include and rebuild or uncheck any unfinished selections. Choose paper size, margin and film. Decals keep their source positions without automatic packing or rotation. Select a decal to edit size, **Print X**, **Print Y** and copies. Extra copies repeat at the same position on separate sheets.

Export the current sheet as SVG or all sheets as PDF. Print at **Actual size / 100%**, with **Fit to page disabled**. Check the 10 mm test square on plain paper before using decal film.

## Rebuild a decal

1. Leave a small margin around the entire marking and choose **Analyse decal**. The app uses the original crop.
2. Check **Design details** and **Confirm lettering**. Analysis includes small labels beside the artwork. Correct uncertain characters and remove any unwanted labels. Select **No lettering** to omit all text. If no text was detected, type directly in the empty lettering field to add it. Both types of artwork wait for your confirmation.
3. Choose **Confirm & rebuild**. The model draws graphics, dashes and letter shapes as vector paths. It uses the original lettering as a visual reference without requiring an installed font or local OCR.
4. Compare the preview against the original. Check small details, especially ambiguous characters, white borders and transparent holes. Edit the review to try again, or choose **Apply rebuild** to use the result. The decal retains its position, size, copies and print inclusion. Save the project to keep applied artwork and the reviewed text.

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
