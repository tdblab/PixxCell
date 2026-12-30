// Screenshots, the labels of the "screen at a glance" picture and the quick start, used by the manual page
// (manual.html) and the Word manual.
export const SHOTS = {
  start: [{ img: 'welcome', caption: 'The PixxCell start page. Drop files anywhere on the page, click **Open files**, or click **Try the demo**.' }],
  screen: [{ img: 'screen_labeled', caption: 'The PixxCell screen. The numbers are explained below.' }],
  view2d: [{ img: '2d_plane', caption: 'One plane of a Z-stack. The slider at the bottom moves through the planes; **Max** switches back to the maximum projection.' }],
  channels: [
    { img: 'settings', caption: 'After **Load settings**, a note lists the channels that were matched and those that were not found.' },
    { img: 'picker', caption: 'Choosing a color or a lookup table for a channel.' },
    { img: 'tooltip', caption: 'Point at any **?** to see what a setting does.' },
  ],
  slices: [{ img: 'slices', caption: 'The Slices view: from the top (XY), the front (XZ, below) and the side (YZ, right), linked by the crosshair.' }],
  view3d: [
    { img: '3d_mip', caption: '3D view, Max intensity mode.' },
    { img: '3d_shaded', caption: '3D view, Shaded mode, with the View tab open.' },
    { img: '3d_blend', caption: '3D view, Blend mode.' },
  ],
  measure: [{ img: '2d_ruler', caption: 'Zoomed in, with a measurement and the scale bar. The bottom-left corner shows the position and channel values under the mouse.' }],
  snap: [{ img: 'snapshot', caption: 'The Save picture window.' }],
  export: [{ img: 'export', caption: 'The Export window: pick the channels, format, size and shape.' }, { img: 'export_result', caption: 'What Export saves for three channels: seven pictures in one new folder.' }],
  video: [{ img: 'video', caption: 'The Record video window: choose the camera movement, how the channels appear, and the output, then click Record.' }],
  compat: [{ img: 'info', caption: 'The Info tab shows what the file says about itself, and what is drawing the image (graphics card or processor).' }],
};

export const SCREEN_LEGEND = [
  '**File menu:** shows the open file; click it to switch between files, choose a series, open more files or close one.',
  '**View switch:** 2D, Slices or 3D (keys 1, 2, 3).',
  '**Help, full screen, and side panel** on or off.',
  '**Side panel tabs:** Channels (colors and contrast, save and load settings), View (display settings), Info (about the file).',
  '**A channel:** eye to show or hide, color dot, name, Auto contrast, histogram with the black and white handles, and gamma.',
  '**Bottom bar:** Max projection and plane slider, then fit, ruler, scale bar, save picture, record video and **Export**.',
  '**Readout:** position and values under the mouse.',
  '**What is drawing the image** (graphics card or processor) and the credit.',
  '**Scale bar** in micrometers.',
];

export const QUICK_START = [
  ['Open', 'Drag a microscope file onto the page, or click **Open files**. No file? Click **Try the demo**.'],
  ['Look', 'Switch between **2D**, **Slices** and **3D** at the top. Scroll to zoom, drag to move or turn.'],
  ['Adjust', 'In **Channels**, show or hide channels, pick colors, and press **Auto** for good contrast.'],
  ['Save', 'Click the camera for a picture (PNG, JPEG, TIFF, BMP, up to 8K) or the video camera for a video. **Export** saves every channel and combination into a new folder.'],
];
