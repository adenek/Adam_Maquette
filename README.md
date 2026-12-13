# Decal Studio

Decal Studio lets you select markings from a photo or scan, rebuild them as vector artwork with GPT-6.3 Astra, and print them at a measured size. Selection, measurement, layout and export run locally. Analysis and rebuilding need internet access and an OpenAI API key.

Designed for desktop use with a current version of Chrome or Microsoft Edge on Windows. Use a browser window at least 1000 pixels wide. The picture fills the workspace. **Preparation & decals**, **Print preview**, and **Detail & rebuild** stay on the canvas as floating panels: drag their title bars to move them, or click their arrows to expand or collapse them in place. Panel positions are remembered on this computer. Roll the mouse wheel over the picture to zoom around the cursor (10–1600%). Use the hand tool or hold the middle mouse button to pan.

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

1. Click **Upload image** (or drop an image into the workspace). The crop editor opens first: draw the area to keep, move it, resize its handles, or enter pixel dimensions. Click **Crop & continue**, or **Use full image**. You can also use **Crop picture** for the current image. Cropping keeps the original pixels without resizing. Applying a crop resets measurements and decals; **Restore uncropped picture** in Preparation & decals restores the previous picture and work.
2. Select the reference tool and draw a rectangle around a feature whose physical width or height you know. Enter that measurement in millimetres and click **Apply measurement**. The whole source image and every extracted decal use that same calibration.
3. Extract complete markings. Keep letters, disconnected symbols, and dashed lines together; omit printed reference labels that should not become decals. **Auto-detect** creates candidates that are initially excluded from printing. Click a detected rectangle directly on the picture to see its preview, then choose **Add to print**. **Remove from print** keeps the decal available for later; its list checkbox does the same. Manually drawn decals start included. Use **Size & copies** to edit quantities or permanently delete a region.
4. Select the decal and open **Detail & rebuild**. Follow the review steps below for each decal you want to print. Exclude any unfinished selections before exporting.
5. Choose paper size and page margin. Decals keep their source positions, with no automatic packing or rotation. Adding or removing one leaves the others in place. **Print X / Print Y** in the selected decal's settings provide manual positions in millimetres. Additional copies repeat at the same position on separate sheets. Out-of-page decals are flagged for manual adjustment.
6. Export SVG for editing or PDF for printing. Print at **Actual size / 100%**, with **Fit to page disabled**. Check the calibration square on plain paper before using decal film.

The reference establishes physical size; no model-scale conversion is required. Changing the reference measurement updates the decal dimensions.

## Rebuild a decal

1. Leave a small margin around the entire marking and choose **Analyse decal**. The app uses the original crop even when the cleaned view is active. There is no need to remove the backing first.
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
