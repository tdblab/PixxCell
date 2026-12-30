# PixxCell Viewer

**See your microscope images in 2D and 3D, right in your web browser.** Drop a file onto the page and it opens within seconds. There is nothing to install, and your images never leave your computer.

### [Open PixxCell Viewer](https://pixxcell.org/) · [Read the manual](https://tirthadasbanerjee.com/PixxCell/manual.html) · 






https://github.com/user-attachments/assets/1733cd39-f827-4ce6-bd16-f9f05b53dd70







![PixxCell Viewer showing a 3D image stack](docs/jpg/3d_shaded.jpg)

## One click: every channel and every combination

Press **Export**, choose a place such as your Desktop, and PixxCell makes a new folder there with each channel on its own, every pair, and all of them together. Pick PNG, JPEG, TIFF or BMP, up to 8K, and a shape: 1:1, 4:3, 16:9 or 9:16. Nothing is stretched. A live preview lets you drag and zoom until exactly the tissue you want is in the frame.

![The Export window with its live preview](docs/jpg/export.jpg)

![Seven pictures exported from a three channel image](docs/jpg/export_result.jpg)

<sub>Making a folder works in Chrome and Edge on computers. In other browsers you get the same folder as one ZIP file.</sub>

## Get started in three steps

1. Open **[PixxCell](https://tirthadasbanerjee.com/PixxCell/)** in Chrome, Edge, Firefox or Safari.
2. Drag your image file onto the page, or click **Open files**. No file at hand? Click **Try the demo**.
3. Look around: drag to turn the 3D view, scroll to zoom, and use the **Channels** panel on the right to change colors and contrast.

Not sure what a setting does? Rest your mouse on the **?** next to it. Press **H** (or the **?** at the top right) at any time to open the manual, and click the PixxCell logo to go back to the home screen.

## What you can do

- **2D view:** see every pixel at full quality, zoom in smoothly, step through the planes of a stack, or show the brightest point through all planes at once (maximum projection).
- **Slices:** see three cuts through a stack (from the top, the front and the side) and click to move through it.
- **3D view:** turn and zoom your stack in real time. Choose Max intensity, Blend (see-through) or Shaded (solid, with light and shadow), crop it, or stretch it in depth.
- **Channels:** hide or show each one, pick any color, and set the contrast with a histogram you can drag, or let **Auto** choose.
- **Measure:** show a scale bar in micrometers, and measure any distance with the ruler.
- **Save pictures** as PNG, JPEG, TIFF or BMP, at screen size or up to 8K for posters and papers.
- **Export all combinations:** every channel and mix of channels, saved in one go, for one plane, the maximum projection or every plane of a stack.
- **Give two samples the same brightness:** save the channel settings (names, colors, black, white and gamma) and load them with another image. Channels are matched by name, and settings from Embryo Aligner work too. Only compare images taken with the same laser power, gain and exposure.
- **Make videos in one click:** pick a camera move (turntable, tumble, rock, orbit, zoom, or your own path through views you choose), show the channels together, one by one, building up or side by side, and save it as MP4, GIF or PNG frames, wide, square or phone shaped, at up to 4K.

| 2D view | Slices | Save a picture | Make a video |
|---|---|---|---|
| ![2D view](docs/jpg/2d.jpg) | ![Slices](docs/jpg/slices.jpg) | ![Save picture](docs/jpg/snapshot.jpg) | ![Record video](docs/jpg/video.jpg) |

## Name your files so PixxCell knows your genes

If the microscope saved channel names in the file, PixxCell uses them. If not, it reads them from the file name. Split the parts with underscores and write each gene with its dye:

```
DAPI_sal-alexa546_fz4-alexa647_omb-alexa488_40x_oil.oir
```

This gives the channels **DAPI**, **sal**, **fz4** and **omb**, each with a color close to its dye. For most confocal files, PixxCell matches each gene to the right channel by the laser recorded in the file, so the order does not matter. Parts like `40x_oil`, `rep2` or `01` are skipped.

A file with any other name, such as `image_0042.tif`, opens normally too. Its channels are called Channel 1, 2, 3, and you can click a name to change it. The manual explains all the naming options.

## Files PixxCell can open

Microscopes: OME-TIFF, TIFF, BigTIFF and ImageJ TIFF; Zeiss CZI (including JPEG-XR) and LSM; Nikon ND2; Leica LIF, LOF and XLEF; Olympus OIR, OIB and OIF; Imaris IMS; MetaMorph ND and STK (for example LiveSR or VisiView spinning disk); Abberior OBF (STEDYCON, Imspector); DeltaVision; ICS/IDS; Bio-Rad PIC. Slide scanners: Aperio SVS, Hamamatsu NDPI, Leica SCN, Ventana BIF, Olympus VSI, Akoya QPTIFF. Large datasets: OME-Zarr, N5, BigDataViewer (XML + HDF5), KLB. Other: DICOM (including whole-slide), NIfTI/Analyze, NRRD, MRC and EM maps, Gatan DM3/DM4, Amira/Avizo, FITS, Vaa3D, OME-XML, and ordinary pictures (PNG, JPEG, BMP, WebP, GIF, PGM/PPM). For the few formats not covered yet (for example Zeiss ZVI or 3DHistech MRXS), open the file in Fiji and save it as OME-TIFF.

## Works everywhere

- **Any modern browser:** Chrome, Edge, Firefox and Safari, on Windows, Mac, Linux, Chromebooks, iPads and Android tablets (with touch: drag and pinch).
- **Any computer:** PixxCell uses your graphics card when there is one, and your processor when there is not.
- **Big files:** 2D always shows full resolution. For 3D, PixxCell loads a version that fits your graphics card, and you can ask for more detail in the View tab.
- **Private:** everything happens on your own computer. Your images are never uploaded anywhere. The website only counts visits, without cookies (using [GoatCounter](https://www.goatcounter.com)); offline copies send nothing.
- **Offline:** download `index.html` from this repository and double-click it. PixxCell then works without internet.

## For developers

PixxCell is a single static page built with Preact and esbuild. To build it from the source:

```
npm install
node build.mjs          # makes dist/index.html
node build-manual.mjs   # makes dist/manual.html
```

## Credits

Designed by **Tirtha Das Banerjee** ([tirthadasbanerjee.com](https://tirthadasbanerjee.com)). The microscope file readers are shared with D-CIPHER. Built with Preact, esbuild, fflate, fzstd, mp4-muxer, webm-muxer, gifenc, jpegxr, OpenJPEG and CharLS (Cornerstone codecs) and jpeg-lossless-decoder-js. Voice in the video tutorial made with Kokoro.

## License

PixxCell Viewer is free software, released under the GNU General Public License, version 3 or later (see [LICENSE](LICENSE)). You may use, study, share and change it, and if you share a changed version it must also be released under the same license. The libraries it uses are open source under MIT or BSD licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). PixxCell Viewer contains no code from microscope manufacturers. The Olympus OIR reader is derived from the GPL-licensed Bio-Formats project, and the Abberior OBF reader was written with reference to it. The full texts are also in the app itself, under **Licenses** at the bottom right.

**For research and teaching only.** PixxCell Viewer is not a medical device. Do not use it for diagnosis or treatment.

Product names such as ZEISS, Leica, Nikon, Olympus, Imaris, ImageJ and Fiji belong to their owners and only say which files can be opened. PixxCell Viewer is an independent project, not connected to or approved by any of them, or by makers of other products with a similar name.
