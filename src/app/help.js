// SPDX-License-Identifier: GPL-3.0-or-later
// Plain-language manual (shown inside PixxCell under Help, and used to build manual.html) and the "?" tips.

const C = { bg: '#0d1016', line: '#2a3140', text: '#cfd5e2', mute: '#7d8596', cyan: '#3EE6E0', mag: '#FF3DF0', grn: '#3DFF7A', blu: '#4F7BFF' };

export const ILLUSTRATIONS = {
  channels: `<svg viewBox="0 0 640 220" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">
  <rect width="640" height="220" rx="14" fill="${C.bg}"/>
  ${[[30, 'DAPI', C.blu], [150, 'Gene A', C.grn], [270, 'Gene B', C.mag]].map(([x, n, col], i) => `
  <g transform="translate(${x},34)"><rect width="96" height="96" rx="8" fill="#000" stroke="${C.line}"/>
  ${i === 0 ? '<circle cx="34" cy="40" r="16" fill="#bbb"/><circle cx="66" cy="62" r="14" fill="#999"/>' : i === 1 ? '<circle cx="34" cy="40" r="26" fill="none" stroke="#aaa" stroke-width="5"/><circle cx="66" cy="62" r="22" fill="none" stroke="#888" stroke-width="5"/>' : '<circle cx="22" cy="30" r="3" fill="#eee"/><circle cx="46" cy="52" r="3" fill="#eee"/><circle cx="70" cy="44" r="3" fill="#eee"/><circle cx="60" cy="76" r="3" fill="#eee"/><circle cx="30" cy="64" r="3" fill="#eee"/>'}
  <text x="48" y="118" fill="${col}" font-size="14" font-weight="700" text-anchor="middle">${n}</text></g>`).join('')}
  <text x="378" y="88" fill="${C.mute}" font-size="30">→</text>
  <g transform="translate(420,22)"><rect width="190" height="120" rx="8" fill="#000" stroke="${C.line}"/>
  <circle cx="70" cy="50" r="17" fill="${C.blu}" opacity=".85"/><circle cx="120" cy="78" r="15" fill="${C.blu}" opacity=".85"/>
  <circle cx="70" cy="50" r="28" fill="none" stroke="${C.grn}" stroke-width="5"/><circle cx="120" cy="78" r="24" fill="none" stroke="${C.grn}" stroke-width="5"/>
  ${[[56, 38], [82, 62], [108, 56], [98, 96], [64, 74]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="${C.mag}"/>`).join('')}
  <text x="95" y="142" fill="${C.text}" font-size="14" font-weight="700" text-anchor="middle">Merged picture</text></g>
  <text x="320" y="200" fill="${C.mute}" font-size="13" text-anchor="middle">Each channel is a grey picture of one dye. PixxCell gives each its color and adds them together.</text></svg>`,

  zstack: `<svg viewBox="0 0 640 230" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">
  <rect width="640" height="230" rx="14" fill="${C.bg}"/>
  ${[0, 1, 2, 3, 4].map((k) => `<g transform="translate(${40 + k * 14},${40 + k * 22})"><path d="M0 30 L120 0 L200 30 L80 60 Z" fill="#0a0c10" stroke="${k === 2 ? C.cyan : C.line}" stroke-width="${k === 2 ? 2.5 : 1.2}"/>
  <circle cx="${80 + k * 6}" cy="30" r="${4 + (k === 2 ? 5 : k === 1 || k === 3 ? 3 : 1)}" fill="${C.mag}" opacity="${k === 2 ? 1 : 0.5}"/></g>`).join('')}
  <text x="262" y="112" fill="${C.cyan}" font-size="13" font-weight="700">← one plane</text>
  <text x="170" y="222" fill="${C.mute}" font-size="13" text-anchor="middle">Z-stack: pictures taken at different depths</text>
  <text x="500" y="66" fill="${C.text}" font-size="14" font-weight="700" text-anchor="middle">Max projection</text>
  <g transform="translate(440,80)"><rect width="120" height="90" rx="8" fill="#000" stroke="${C.line}"/>
  <circle cx="60" cy="45" r="10" fill="${C.mag}"/><circle cx="30" cy="30" r="5" fill="${C.mag}"/><circle cx="92" cy="60" r="6" fill="${C.mag}"/></g>
  <text x="500" y="196" fill="${C.mute}" font-size="12.5" text-anchor="middle">the brightest value through all planes,</text>
  <text x="500" y="212" fill="${C.mute}" font-size="12.5" text-anchor="middle">so everything shows in one picture</text></svg>`,

  levels: `<svg viewBox="0 0 640 210" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">
  <rect width="640" height="210" rx="14" fill="${C.bg}"/>
  <g transform="translate(40,30)"><path d="M0 120 ${Array.from({ length: 60 }, (_, i) => `L${i * 9} ${120 - 110 * Math.exp(-((i - 6) ** 2) / 18) - 14 * Math.exp(-((i - 30) ** 2) / 60)}`).join(' ')} L540 120 Z" fill="#1f2a3a"/>
  <line x1="90" y1="0" x2="90" y2="128" stroke="#fff" stroke-width="2.5"/><text x="90" y="146" fill="${C.text}" font-size="13" text-anchor="middle">black point</text>
  <line x1="400" y1="0" x2="400" y2="128" stroke="${C.cyan}" stroke-width="2.5"/><text x="400" y="146" fill="${C.cyan}" font-size="13" text-anchor="middle">white point</text>
  <defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="${C.grn}"/></linearGradient></defs>
  <rect x="90" y="156" width="310" height="10" fill="url(#g)"/><rect x="0" y="156" width="90" height="10" fill="#000" stroke="${C.line}"/><rect x="400" y="156" width="140" height="10" fill="${C.grn}"/>
  <text x="20" y="-8" fill="${C.mute}" font-size="12.5">many dark background pixels</text><text x="300" y="70" fill="${C.mute}" font-size="12.5">fewer bright signal pixels</text></g></svg>`,

  render3d: `<svg viewBox="0 0 640 200" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">
  <rect width="640" height="200" rx="14" fill="${C.bg}"/>
  ${[['Max intensity', 'brightest point along each line of sight', 0], ['Blend', 'a see-through cloud', 1], ['Shaded', 'blend with light and shadow', 2]].map(([t, s, k], i) => `
  <g transform="translate(${30 + i * 205},26)"><rect width="180" height="110" rx="10" fill="#000" stroke="${C.line}"/>
  ${k === 0 ? `<circle cx="70" cy="55" r="30" fill="${C.grn}" opacity=".55"/><circle cx="105" cy="60" r="26" fill="${C.grn}" opacity=".55"/>` : k === 1 ? `<circle cx="70" cy="55" r="30" fill="${C.grn}" opacity=".35"/><circle cx="105" cy="60" r="26" fill="${C.grn}" opacity=".7"/>` : `<defs><radialGradient id="s${i}" cx=".35" cy=".3"><stop offset="0" stop-color="#d9ffe5"/><stop offset=".5" stop-color="${C.grn}"/><stop offset="1" stop-color="#0b3a1c"/></radialGradient></defs><circle cx="70" cy="55" r="30" fill="url(#s${i})"/><circle cx="108" cy="62" r="26" fill="url(#s${i})"/>`}
  <text x="90" y="134" fill="${C.text}" font-size="14" font-weight="700" text-anchor="middle">${t}</text>
  <text x="90" y="152" fill="${C.mute}" font-size="12" text-anchor="middle">${s}</text></g>`).join('')}</svg>`,

  pixels: `<svg viewBox="0 0 640 190" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">
  <rect width="640" height="190" rx="14" fill="${C.bg}"/>
  <g transform="translate(36,24)">${Array.from({ length: 64 }, (_, i) => { const x = i % 8, y = i / 8 | 0; const v = Math.round(255 * Math.exp(-((x - 3.5) ** 2 + (y - 3.5) ** 2) / 6)); return `<rect x="${x * 17}" y="${y * 17}" width="16" height="16" fill="rgb(${v},${v},${v})"/>`; }).join('')}</g>
  <text x="104" y="176" fill="${C.mute}" font-size="12.5" text-anchor="middle">zoomed in: a grid of pixels</text>
  <g font-size="13.5" fill="${C.text}"><text x="230" y="50"><tspan font-weight="700" fill="${C.cyan}">Pixel size</tspan> tells how big each square is in the sample,</text>
  <text x="230" y="69">for example 0.2 µm. PixxCell reads it from the file</text>
  <text x="230" y="88">to draw scale bars.</text>
  <text x="230" y="120"><tspan font-weight="700" fill="${C.cyan}">Bit depth</tspan> is how many brightness steps a pixel can have:</text>
  <text x="230" y="139">8-bit = 256 steps, 12-bit = 4,096, 16-bit = 65,536.</text>
  <text x="230" y="158">PixxCell keeps all of them, so faint signal is not lost.</text></g></svg>`,
};

// Short explanations behind every "?"
export const TIPS = {
  eye: 'Show or hide this channel.',
  color: 'Pick the color this channel is drawn in. A lookup table (LUT) such as Fire or Viridis shows brightness as a range of colors, which helps to see small differences in one channel.',
  name: 'The channel name, read from the file (or the file name). Click to rename it; the name appears in saved pictures and videos.',
  names: 'Where the channel names come from: first the names saved by the microscope, then the file name (for example DAPI_sal(alexa546)_fz4(alexa647).oir gives DAPI, sal and fz4), otherwise Channel 1, 2, 3. A file with a random name opens fine; click a name to change it. See the Help manual, section "How to name your files".',
  histogram: 'How many pixels of the max projection have each brightness (dark on the left, bright on the right). Drag the white handle (black point) and the cyan handle (white point) to set the contrast. This only changes how the image looks; your data is never changed.',
  black: 'Black point: values at or below this number show as black. Raise it to remove background haze.',
  white: 'White point: values at or above this number show at full brightness. Lower it to make dim signal brighter.',
  gamma: 'Bends the brightness curve. Below 1 brings up faint signal without burning out bright spots; above 1 darkens faint signal. 1 means no change.',
  opacity: '3D Blend and Shaded modes: how solid this channel looks. Higher values hide what lies behind it.',
  auto: 'Sets black and white points from what you are looking at (the max projection, or the current plane): the darkest 1% becomes black and only the brightest 0.1% of pixels reach full brightness.',
  settings: 'Save settings writes the name, color, on or off, black, white and gamma of every channel to a small file. Load settings puts them on another image, matched by channel name, so two samples get exactly the same brightness. Settings files from Embryo Aligner work too.',
  autoAll: 'Automatic contrast for every channel at once.',
  plane: 'Moves through the Z-stack, one depth (optical section) at a time. Keyboard: up and down arrows.',
  mip: 'Max projection: each pixel shows its brightest value through all planes, so the whole stack appears in one picture. Turn it off to step through single planes.',
  time: 'Moves through the time points of a time-lapse.',
  rotate: 'Turns the 2D image by any angle around the middle of the view. You can also hold Shift and drag on the image, press R (Shift + R turns the other way), or twist with two fingers on a touch screen. The buttons below turn it a quarter turn, Flip mirrors what you see left to right or top to bottom, and Reset goes back to the original. Saved pictures and videos keep the turn, and measurements and pixel values stay correct.',
  smooth: 'Smooth pixels when you zoom in close. Turn it off to see the true square pixels of the camera.',
  blend2d: 'How channels are combined. Add mixes them like light (green + magenta looks white where both are present). Brightest shows only the strongest channel at each pixel.',
  bg: 'Background color behind the image. White can look better in printed figures for 3D and slice views.',
  mode3d: 'Max intensity: the brightest point along each line of sight, like an X-ray; clear and the usual choice for fluorescence. Blend: a see-through cloud where dense signal hides what is behind it. Shaded: Blend with light and shadow, so cells look solid.',
  cut: 'Blend and Shaded modes: anything dimmer than this share of the display range is fully see-through, so faint background does not fog the view. Raise it if the volume looks hazy; lower it to show faint structures.',
  quality: 'How finely the volume is sampled when it stands still. Best is sharpest; Fast suits slow computers. A quick preview is always used while you turn the volume.',
  detail: 'How much of your data is loaded for the 3D and slice views. Higher shows finer detail but needs more graphics memory. The 2D view always uses the full resolution.',
  zscale: 'Stretches the depth. Use it when the sample looks too flat or too tall. 1 is the true shape from the file.',
  brightness: 'Overall brightness of the 3D picture.',
  box: 'Draws the outline of the volume, which helps to see its orientation. Switch it off to leave these lines out of the view, a saved picture or a video.',
  ortho: 'Perspective: far things look smaller, like your eyes see. Orthographic: no perspective, sizes stay true and the scale bar can be shown.',
  crop: 'Cut away part of the volume to look inside. Drag the two ends of each bar; the bars are left to right (X), top to bottom (Y) and first to last plane (Z).',
  views: 'Jump to a standard view: Top (as in the microscope), Front, Side, or a 3D angle.',
  scalebar: 'Shows a scale bar in micrometers. It needs the pixel size, which most microscope files contain. In 3D with perspective, it is true for the middle of the volume (nearer parts look bigger); in orthographic projection it is true everywhere.',
  ruler: 'Measure a distance: click the start, then click the end. The length appears on the line. Up to eight measurements stay on screen.',
  fit: 'Fit the whole image on the screen (or double-click the image).',
  exportwhat: 'Singles + all combinations saves each channel on its own, then every pair, every group of three and so on. With 3 channels that is 7 pictures.',
  exportsize: 'Original pixels (2D) saves the whole image, one to one. The other choices set the longer side: screen size, twice that, 4K or 8K. In 2D the picture keeps the shape of your image.',
  exportshape: 'The width to height of the pictures. Automatic keeps the shape of the image in 2D (a square image stays square) and the shape of the screen in Slices and 3D. With 1:1, 4:3, 16:9 or 9:16 the picture is never stretched or cut: plain background is added around it.',
  exportplanes: 'For a Z-stack: save only what is shown now, or one picture for every plane (each combination gets its own sub-folder).',
  snapshot: 'Save what you see as a picture: PNG, JPEG, TIFF or BMP, at screen size up to 8K.',
  video: 'Record the 3D view turning, or a walk through the planes, as a video file. Pick a movement, press Record, and PixxCell saves it when it is done.',
  series: 'Some files hold several images (series or positions). Pick which one to show.',
  engine: 'What draws the image. A graphics card (GPU) is fastest; without one, PixxCell uses the processor (CPU), which works but is slower in 3D.',
  slices: 'Three cuts through the stack at right angles: from the top (XY), from the front (XZ) and from the side (YZ). Click to move the crosshair; scroll over a panel to step through it.',
  format: 'PNG: sharp and lossless, best for figures. JPEG: small files for slides and email. TIFF: lossless, for journals and ImageJ (keeps the pixel size). BMP: for older programs.',
  size: 'Picture size in pixels. Screen size saves what you see; 4K and 8K are for posters and big figures. Original pixels (2D only) saves every pixel of the image, one to one. In 2D the picture has the shape of your image, so a square image gives a square picture.',
  legend: 'Writes the channel names, in their colors, in the corner of the picture.',
  preset: 'The movement of the camera during the video. All start from the view you have now.',
  vres: 'Video size. 1080p (Full HD) plays everywhere; 4K is sharper but larger and slower to make.',
  fps: 'Frames per second. 30 is smooth; 60 is smoother but takes twice as long to make.',
  duration: 'Length of the video in seconds.',
  turns: 'How many full turns (or swings, for Rock) the camera makes during the video. More turns make it move faster.',
  vdir: 'Which way the camera turns: clockwise or counterclockwise.',
  vback: 'Ends the path by moving back to the first view, so the video can play in a loop.',
  steptime: 'How long each step is shown, for example each channel alone. The change to the next step is a short fade. The video length is the number of steps times this.',
  vtitle: 'Text written at the bottom of every frame, for example the sample name or the genes.',
  timelapse: 'Goes through the time points of the file from first to last during the video. Each time point is read from the file, so this takes longer.',
  tstamp: 'Writes the time point (for example 3 / 20) in the top right corner.',
  vformat: 'Video: an MP4 (or WebM) file that plays everywhere. GIF: an animation that plays in slides and chats; smaller frames and fewer colors. PNG frames: every frame as a picture in one ZIP file, for video editing programs.',
  vshape: 'Wide 16:9 for screens and slides, Square or Phone 9:16 for social media and phones, 4:3 for older projectors.',
  vloop: 'Leaves out the last frame, which would be the same as the first, so the video plays in a smooth endless loop.',
};

// Manual: sections of paragraphs, lists, tips and illustrations
export const MANUAL = [
  { id: 'start', title: 'Welcome to PixxCell Viewer', blocks: [
    { p: 'PixxCell shows microscope images in your web browser, in 2D and in 3D, with nothing to install. Drop a file onto the page and it appears within seconds. You can color each channel, change the contrast, look at the stack from any angle, measure distances, and save high-resolution pictures and videos.' },
    { tip: 'Your images never leave your computer. PixxCell is only the program; all the work happens on your own graphics card or processor, so it is safe for unpublished and confidential data.' },
    { p: 'PixxCell works in Chrome, Edge, Firefox and Safari, on Windows, Mac, Linux and tablets, with any graphics card (NVIDIA, AMD, Intel, Apple) or with none.' },
  ] },
  { id: 'open', title: 'Opening an image', blocks: [
    { list: ['Drag one or more files from your folder onto the PixxCell page, or click **Open files**.', 'No file at hand? Click **Try the demo** for a made-up 3D sample of cells, outlines and mRNA spots.', 'Opened files are listed in the file menu at the top left; click a name to switch between them. Files with several images (series or positions) get a series menu.', 'Click the **PixxCell logo** (top left) at any time to go back to the home screen. Files you opened stay in the file menu, so you can open them again.'] },
    { p: 'PixxCell opens the formats below directly, with no conversion. **Microscopes:** OME-TIFF and TIFF (including BigTIFF and ImageJ files), Zeiss CZI (also JPEG-XR compressed) and LSM, Nikon ND2, Leica LIF, LOF and XLEF, Olympus OIR, OIB and OIF, Imaris IMS, MetaMorph ND and STK (for example LiveSR or VisiView spinning-disk systems), Abberior OBF (STEDYCON and Imspector), DeltaVision, ICS/IDS (Huygens) and Bio-Rad PIC. '
      + '**Slide scanners:** Aperio SVS, Hamamatsu NDPI, Leica SCN, Ventana BIF, Olympus VSI and Akoya QPTIFF. **Large datasets:** OME-Zarr, N5, BigDataViewer (.xml with .h5) and KLB. '
      + '**Other science images:** DICOM (also whole-slide), NIfTI and Analyze, NRRD, MRC and EM .map, Gatan DM3 and DM4, Amira/Avizo, FITS, Vaa3D and OME-XML. **Pictures:** PNG, JPEG, BMP, WebP, GIF, PGM and PPM. '
      + 'Compressed files are fine too (LZW, Deflate, Zstd, JPEG, JPEG 2000, JPEG-XR, JPEG-LS, Blosc). For the few formats PixxCell cannot open yet (for example Zeiss ZVI, 3DHistech MRXS or SlideBook), it tells you how to save the file as OME-TIFF.' },
    { tip: 'Some formats are a file plus a folder, or a folder only: a MetaMorph **.nd** file with its **.STK** files, an Olympus **.vsi** file with its **_name_** folder, an **.oif** file with its **.oif.files** folder, an **OME-Zarr** or **N5** folder, a LAS X **.xlef** experiment folder, or a folder of **DICOM** slices. Drop the folder that holds them onto the page (from the PixxCell website; a copy saved on your computer may not be allowed to look inside folders). Pairs such as .ics/.ids or .hdr/.img can also be selected together with Open files.' },
    { tip: 'Want PixxCell to name your channels by gene? Put the gene and dye names in the file name, for example **DAPI_sal(alexa546)_fz4(alexa647).oir**. See **How to name your files** below.' },
  ] },
  { id: 'primer', title: 'A two-minute guide to microscope images', blocks: [
    { p: '**Channels.** A fluorescence microscope takes one grey picture for each dye. Each grey picture is a channel. Colors are not in the file; they are added by the viewer, so you can choose them freely.' },
    { ill: 'channels' },
    { p: '**Z-stack.** A confocal or light-sheet microscope takes pictures at many depths. Each picture is a plane (an optical section). Together they form a Z-stack, which PixxCell can show plane by plane, as a maximum projection, as three slices, or as a 3D volume.' },
    { ill: 'zstack' },
    { p: '**Pixels, pixel size and bit depth.** An image is a grid of pixels. The file usually records how big each pixel is in the sample, which PixxCell uses for scale bars and measurements. Bit depth is how many brightness steps a pixel can hold; microscopes often record 12 or 16 bits, many more than a screen can show, which is why contrast settings matter.' },
    { ill: 'pixels' },
  ] },
  { id: 'names', title: 'How to name your files', blocks: [
    { p: 'If you name your file in the way shown here, PixxCell reads the gene names from it, gives each channel the right name, and colors it like its dye. Naming is not required: a file with any other name opens normally, and its channels are called Channel 1, 2, 3.' },
    { p: '**The pattern.** Parts marked (optional) can be left out.' },
    { code: 'DAPI_gene1(dye1)_gene2(dye2)_gene3(dye3)_Brightfield_40x_oil_extra-info.oir' },
    { table: { head: ['Part', 'Example', 'Needed?'], rows: [
      ['Nuclear stain', 'DAPI or Hoechst', '(optional) leave it out if you did not stain nuclei'],
      ['One part per gene: the gene name, then its dye in round brackets', 'sal(alexa546)', 'Yes, at least one'],
      ['Brightfield (plain light) channel', 'Brightfield, BF, DIC, TD or Trans', '(optional) only if you recorded one'],
      ['Objective lens', '20x, 40x_oil, 60x_water', '(optional)'],
      ['Extra information', 'WT, mutant, rep2, 01', '(optional) PixxCell skips it'],
      ['File ending', '.oir, .czi, .lif, .ims, .tif', 'Added by the microscope'],
    ] } },
    { p: '**Examples.** For an image taken with DAPI (405 nm laser), Alexa 488, Alexa 546 and Alexa 647:' },
    { list: [
      '**DAPI_omb(alexa546)_sal(alexa488)_optix(alexa647)_WT.oir** gives DAPI, omb, sal and optix.',
      '**DAPI_gad2(alexa546)_nrp1a(alexa488)_neuroD(alexa647)_mutant.ims** gives DAPI, gad2, nrp1a and neuroD.',
      '**omb(alexa546)_sal(alexa488)_40x_oil.czi** has no DAPI, so just leave it out.',
      '**DAPI_gad2(alexa546)_nrp1a(alexa488)_brightfield_mutant.ims** adds a brightfield channel.',
    ] },
    { p: '**Simple rules.** Separate the parts with an underscore ( _ ). Always write the dye: a file name with no dye or stain in it (such as **sal_fz4_omb.tif**) is treated as a random name. Do not put spaces, underscores or dashes inside a gene name; write **fz4**, not **fz-4** or **fz_4**. Upper and lower case do not matter for dyes.' },
    { p: '**Other ways to write the dye.** Round brackets are clearest, but these also work: square brackets **sal[alexa546]**, a dash **sal-alexa546**, the dye joined to the gene **salalexa546**, or the dye as its own part **sal_alexa546**. Alexa dyes can be written in short: **alexa546**, **AF546**, **A546**, or just **546** inside brackets.' },
    { p: '**Which gene goes with which channel.** Most confocal files (such as OIR, CZI, LIF and ND2) record the laser used for each channel. PixxCell then matches each gene to the channel whose laser fits its dye, so the order of the genes in the file name does not matter, and DAPI or Hoechst goes to the lowest laser. If the file has no laser record (for example a plain TIFF), the parts are used in order: the first part is channel 1, the second is channel 2, and so on. In that case, write the names in the same order as the channels.' },
    { p: '**Parts that are skipped.** These never count as channels: the objective lens (**10x**, **20x**, **40x_oil**, **60x_water**, **63x**, **100x**); plain numbers and run labels at the end (**01**, **2**, **rep1**, **r2**, **run1**, **pos1**, **neg1**); and any part that contains **wt**, **mut**, **mutant**, **rnai**, **control** or **ctrl**.' },
    { p: '**Brightfield and nuclear stains.** A part written **Brightfield**, **Bright_field**, **BF**, **DIC**, **TD**, **TL**, **T-PMT**, **ESID**, **Trans**, **Transmitted**, **Phase** or **Phase-contrast** is read as a brightfield channel. **DAPI**, **Hoechst** (also **Hoechst33342**), **DRAQ5** and **SYTOX** are read as nuclear stains.' },
    { p: '**Where names come from, in order.** First, real names saved by the microscope in the file (for example **DAPI** or **sox2**; plain labels such as **Ch1** do not count). Second, the file name, as described here. Third, **Channel 1**, **Channel 2** and so on. If the file name names fewer channels than the image has, the extra ones are called Channel 4, Channel 5 and so on.' },
    { p: '**All the dyes PixxCell knows.** Write the text in the first column inside the brackets. The dye sets the starting color, close to the color the dye really gives off; you can change any color in the Channels tab.' },
    { table: {"head": ["Write in the file name", "Dye", "Laser line"], "rows": [["alexa405 (or AF405, A405, 405)", "Alexa 405", "405 nm"], ["alexa350 (or AF350, A350, 350)", "Alexa 350", "405 nm"], ["bfp", "BFP", "405 nm"], ["pacificblue", "Pacific Blue", "405 nm"], ["tagbfp", "TagBFP", "405 nm"], ["dapi", "DAPI", "405 nm"], ["hoechst", "Hoechst", "405 nm"], ["atto425", "Atto 425", "445 nm"], ["alexa430 (or AF430, A430, 430)", "Alexa 430", "445 nm"], ["cfp", "CFP", "458 nm"], ["cy2", "Cy2", "488 nm"], ["gfp", "GFP", "488 nm"], ["mneongreen", "mNeonGreen", "488 nm"], ["alexa488 (or AF488, A488, 488)", "Alexa 488", "488 nm"], ["fitc", "FITC", "488 nm"], ["fam", "FAM", "488 nm"], ["atto488", "Atto 488", "488 nm"], ["sytox", "SYTOX Green", "488 nm"], ["yfp", "YFP", "514 nm"], ["venus", "Venus", "514 nm"], ["citrine", "Citrine", "514 nm"], ["atto520", "Atto 520", "514 nm"], ["alexa514 (or AF514, A514, 514)", "Alexa 514", "514 nm"], ["atto532", "Atto 532", "532 nm"], ["alexa532 (or AF532, A532, 532)", "Alexa 532", "532 nm"], ["alexa555 (or AF555, A555, 555)", "Alexa 555", "561 nm"], ["cy3", "Cy3", "561 nm"], ["tritc", "TRITC", "561 nm"], ["alexa546 (or AF546, A546, 546)", "Alexa 546", "561 nm"], ["atto550", "Atto 550", "561 nm"], ["tamra", "TAMRA", "561 nm"], ["tdtomato", "tdTomato", "561 nm"], ["rfp", "RFP", "561 nm"], ["atto565", "Atto 565", "561 nm"], ["mscarlet", "mScarlet", "561 nm"], ["cy3.5", "Cy3.5", "561 nm"], ["alexa568 (or AF568, A568, 568)", "Alexa 568", "561 nm"], ["star580 (or STAR-580)", "STAR 580", "561 nm"], ["mcherry", "mCherry", "594 nm"], ["texasred", "Texas Red", "594 nm"], ["starorange (or STAR-ORANGE)", "STAR ORANGE", "594 nm"], ["alexa594 (or AF594, A594, 594)", "Alexa 594", "594 nm"], ["atto590", "Atto 590", "594 nm"], ["atto594", "Atto 594", "594 nm"], ["alexa610 (or AF610, A610, 610)", "Alexa 610", "594 nm"], ["alexa633 (or AF633, A633, 633)", "Alexa 633", "640 nm"], ["star635p (or STAR-635P)", "STAR 635P", "640 nm"], ["starred (or STAR-RED)", "STAR RED", "640 nm"], ["atto633", "Atto 633", "640 nm"], ["atto647", "Atto 647", "640 nm"], ["alexa647 (or AF647, A647, 647)", "Alexa 647", "640 nm"], ["cy5", "Cy5", "640 nm"], ["farred", "Far red", "640 nm"], ["sir", "SiR", "640 nm"], ["atto647n", "Atto 647N", "640 nm"], ["atto655", "Atto 655", "640 nm"], ["alexa660 (or AF660, A660, 660)", "Alexa 660", "640 nm"], ["cy5.5", "Cy5.5", "640 nm"], ["draq5", "DRAQ5", "640 nm"], ["alexa680 (or AF680, A680, 680)", "Alexa 680", "640 nm"], ["irfp", "iRFP", "640 nm"], ["atto700", "Atto 700", "640 nm"], ["alexa700 (or AF700, A700, 700)", "Alexa 700", "640 nm"], ["cy7", "Cy7", "730 nm"], ["alexa750 (or AF750, A750, 750)", "Alexa 750", "730 nm"]]} },
    { tip: 'You can always fix a name by hand: click the channel name in the Channels tab and type a new one. The new name is used in the legend of saved pictures and videos. Renaming in PixxCell does not change your file.' },
  ] },
  { id: 'screen', title: 'The screen at a glance', blocks: [
    { list: ['**Top left:** the PixxCell logo and the file menu (open, switch or close files).', '**Top middle:** the view switch: **2D**, **Slices** and **3D**.', '**Top right:** Help, full screen, and the button that shows or hides the side panel.', '**Right side panel:** **Channels** (colors and contrast), **View** (display settings) and **Info** (what the file says about itself).', '**Bottom:** the plane slider and the tools: fit, ruler, scale bar, snapshot, video and Export.', '**Bottom left:** the position and values under the mouse. **Bottom right:** what is drawing the image (graphics card or processor).'] },
    { tip: 'Every setting has a small ? next to it. Point at it (or tap it) to see what the setting does.' },
  ] },
  { id: 'view2d', title: 'Looking at an image in 2D', blocks: [
    { list: ['**Zoom:** scroll the mouse wheel, pinch on a touch screen, or use + and −. Zoom is centered on the mouse.', '**Move around:** drag the image.', '**Turn and flip:** click the turn button in the bottom bar (or press **R**) for a quarter turn, hold **Shift** and drag to turn by any angle, or use **Turn** and **Flip** in the View tab. Saved pictures and videos keep the turn, and measurements stay correct.', '**Fit:** double-click the image or press F.', '**Planes:** for a Z-stack, the slider at the bottom moves through the planes; **Max** shows the maximum projection of all planes.', '**Values:** the bottom-left corner shows the pixel position and the raw value of every channel under the mouse.'] },
    { p: 'Zoomed out, PixxCell smooths the picture properly, so large images do not look grainy. Zoomed in close, it shows smooth pixels; switch off **Smooth pixels** in the View tab to see the true square camera pixels.' },
  ] },
  { id: 'channels', title: 'Channels, colors and contrast', blocks: [
    { list: ['Click the **eye** to show or hide a channel.', 'Click the **color dot** to choose a color or a lookup table (Fire, Viridis and others).', 'Click the **name** to rename the channel.', 'Drag the two handles on the **histogram** to set the contrast, or type the values. **Auto** sets them for you.', 'Use **Gamma** to bring up faint signal without burning out bright spots.'] },
    { ill: 'levels' },
    { tip: 'Contrast only changes how the image looks on screen and in saved pictures. Your data is never changed. For figures that compare samples, use the same black and white points for all of them.' },
    { p: '**The same look on another image.** **Save settings** writes the name, color, on or off, black, white and gamma of every channel to a small .json file. Open another image and click **Load settings** (or drop the file on the page), and it gets exactly the same brightness, because black and white are stored as camera values.' },
    { list: ['Channels are matched by **name**, not by order. Capital letters and a leading "anti-" do not matter, so **anti-Antp** and **antp** are the same.', 'A note tells you which channels were matched and which were not found. Channels without a match stay as they were. If a name is different, rename the channel and load the file again.', 'Settings files from **Embryo Aligner** work too. They hold one set per objective, such as 10x and 20x. PixxCell picks the one that fits the image and asks you if it is not sure. Single planes and max projection or 3D then each get their own black and white. Gamma is set to the closest match of the brightness scale used there.'] },
    { tip: 'Brightness can only be compared between images taken with the same laser power, gain and exposure. The same settings on screen cannot correct for a different setup at the microscope.' },
  ] },
  { id: 'slices', title: 'Slices: looking inside a stack', blocks: [
    { p: 'The Slices view cuts through the stack at right angles: from the top (XY), from the front (XZ, below) and from the side (YZ, right). Click any panel to move the crosshair there; the other two panels follow. Scroll over a panel to step through it one slice at a time. This is the best way to see where things sit in depth.' },
  ] },
  { id: 'view3d', title: 'The 3D view', blocks: [
    { list: ['**Turn:** drag with the mouse or one finger.', '**Zoom:** scroll, or pinch.', '**Move:** drag with the right mouse button, or with Shift held, or with two fingers.', '**Reset and standard views:** the View tab has Top, Front, Side and 3D buttons; double-click to fit.'] },
    { ill: 'render3d' },
    { p: '**Render mode.** Max intensity is clear and standard for fluorescence. Blend shows a see-through cloud. Shaded adds light and shadow, so nuclei and cells look solid. In Blend and Shaded, each channel also has an **Opacity** slider.' },
    { p: '**Quality and detail.** While you turn the volume, PixxCell draws a quick preview; when you stop, it sharpens the picture to full quality within a moment. **Quality** sets how sharp the still picture is. **Detail** sets how much of a very large file is loaded for 3D; it reloads the file at the new level.' },
    { p: '**Z stretch** makes the stack deeper or flatter if it looks squashed. **Crop** cuts away part of the volume so you can look inside.' },
  ] },
  { id: 'measure', title: 'Scale bar and measuring', blocks: [
    { p: 'The **scale bar** (bottom tool bar) shows micrometers from the pixel size in the file. In 3D it is true for the middle of the volume; with perspective, nearer parts look bigger and farther parts smaller. Choose **Orthographic** projection in the View tab when you need the scale bar to be true everywhere, for example in a figure.' },
    { p: 'To **measure**, click the ruler, then click a start point and an end point on the image. The length appears on the line. Click the ruler again to stop; the bin button clears the measurements.' },
  ] },
  { id: 'snap', title: 'Saving pictures', blocks: [
    { p: 'Click the **camera** (or press S). Choose the format and size, and click Save.' },
    { list: ['**PNG:** sharp and lossless. Best for figures.', '**JPEG:** small files for slides, email and the web.', '**TIFF:** lossless, accepted by journals; ImageJ and Fiji read the pixel size from it.', '**BMP:** for older programs.'] },
    { p: 'Sizes go from the screen size up to **8K** (7680 pixels wide) for posters. In 2D, **Original pixels** saves every pixel of the image, one to one. You can add the scale bar and the channel names, and in 3D leave out the outline box.' },
  ] },
  { id: 'export', title: 'Exporting every channel and combination', blocks: [
    { p: 'Click **Export** (or press E) to save each channel and every combination of channels as separate pictures. With three channels you get 1, 2, 3, 1+2, 1+3, 2+3 and 1+2+3.' },
    { list: ['**Preview:** shows what will be saved. In 2D, drag it to move the tissue and use **Zoom** or the mouse wheel to choose how much is in the frame. **Whole image** puts everything back.', '**Channels:** tick the ones to include. All are ticked to start with, even hidden ones.', '**Save:** singles and all combinations, singles only, or only the merged picture.', '**Format:** PNG, JPEG, TIFF or BMP.', '**Size:** in 2D, **Original pixels** saves the whole image one to one. 8K is the largest choice. Every size uses the frame shown in the preview.', '**Shape:** Automatic, 1:1, 4:3, 16:9 or 9:16. The picture is never stretched or cut; plain background fills the rest of the shape.', '**Planes** (2D, Z-stacks): the picture shown now, or every plane.'] },
    { p: 'Then click **Choose where to save** and pick a place, for example your Desktop or another drive. PixxCell makes a new folder there, named after your file, and puts the pictures in it. Nothing already there is overwritten. Your browser may ask you to allow saving.' },
    { tip: 'Making folders works in Chrome and Edge on computers. In Firefox, Safari and on phones the same folder comes as one ZIP file in your Downloads. The colors, contrast and gamma are the ones on screen, so set them first.' },
  ] },
  { id: 'video', title: 'Making a video', blocks: [
    { p: 'Click the **video camera** (or press V). The video window has three parts: **Camera**, **Channels** and **Output**. Every choice in one part works with every choice in the others.' },
    { p: '**Camera.** Pick a movement, for example a 360° turntable, a gentle rock, a tilted orbit, a zoom, or (in 2D) a walk through the planes. For turning movements you can set the number of turns and the direction. **No movement** keeps the view still. **My own path** moves smoothly through views you choose: click **Set views**, turn and zoom the 3D view, press **Add view** for each view you want (two or more), then press **Done**.' },
    { p: '**Channels.** Choose how the channels appear: all together, one by one and then merged, building up one channel at a time, merged first and then one by one, or side by side in panels next to the merge. Tick the channels to include and use the arrows to change their order. For the step styles, **Time per step** sets how long each step is shown (2 seconds by default), with a short fade between steps. You can also show the channel names, hide the outline box around the sample, add a title, and, for files with several time points, play through time with a time stamp.' },
    { p: '**Output.** Save as a video (MP4 or WebM), an animated GIF for slides and chats, or every frame as PNG pictures in one ZIP file for video editors. Choose the shape (wide, square, phone or 4:3), the size and the frames per second, and click **Record**. Your settings are kept while the file is open.' },
    { p: 'PixxCell draws every frame at full quality itself, rather than filming the screen, so no frames are lost even on a slow computer. The video is saved as MP4 when the browser can make it (Chrome, Edge, Safari), otherwise as WebM, which plays in browsers and in VLC.' },
  ] },
  { id: 'keys', title: 'Keyboard and touch shortcuts', blocks: [
    { list: ['**1, 2, 3:** 2D, Slices, 3D.', '**F** or double-click: fit.  **+ / −:** zoom.', '**Up / Down arrows:** previous / next plane.  **P:** max projection on or off.', '**M:** ruler.  **B:** scale bar.  **S:** save picture.  **E:** export.  **V:** video.', '**R:** turn the 2D image right 90° (**Shift + R:** left).  **Shift + drag:** turn it freely.  **Two-finger twist** on a touch screen also turns it.', '**H** or **?:** open this manual.  **Esc:** close a window.', 'Touch: one finger turns or moves, two fingers pinch to zoom.'] },
  ] },
  { id: 'compat', title: 'Works everywhere', blocks: [
    { p: 'PixxCell is a single web page. It runs in any recent Chrome, Edge, Firefox or Safari on Windows, macOS, Linux, ChromeOS, iPad and Android tablets. It uses the graphics card through WebGL2, which every major card supports (NVIDIA, AMD, Intel, Apple). When no graphics card is available, it switches to a processor-only renderer: 2D and slices work normally, and 3D shows a maximum intensity projection.' },
    { p: 'Large files are fine: PixxCell keeps the full bit depth and resolution for the 2D view and loads a version that fits your graphics memory for 3D. On computers with little memory (or on tablets), choose a lower **Detail** in the View tab.' },
  ] },
  { id: 'faq', title: 'If something goes wrong', blocks: [
    { list: ['**"Not a recognized format":** open the file in Fiji (File > Import > Bio-Formats) and save it as OME-TIFF.', '**The image is black or white:** click **Auto all** in the Channels tab.', '**3D shows only the outline box:** your graphics card may be short of memory. PixxCell normally switches to a lighter 3D version by itself. If not, set **Detail** to **Standard** in the View tab, close other tabs and apps, and make sure your browser is up to date. 2D always works.', '**3D is slow:** set Quality to Fast, lower Detail, or make the window smaller. The bottom-right corner shows whether the graphics card is used.', '**The 3D view is too flat:** raise Z stretch.', '**No scale bar:** the file has no pixel size. Pictures and measurements are then in pixels.', '**The video will not play:** WebM videos play in browsers and VLC; for PowerPoint, record in Chrome or Edge, which make MP4.'] },
  ] },
];
