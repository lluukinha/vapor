interface Size { width: number; height: number }

export function fitWidescreen({ width, height }: Size): Size {
  const units = Math.max(1, Math.floor(Math.min(width / 16, height / 9)));
  return { width: units * 16, height: units * 9 };
}

// Logical viewports only. Preserve the display shape in fullscreen and use
// 16:9 in a window, bounded by the current display's physical pixel count.
export function layoutResolutions(size: Size, scaleFactor: number, preferred: number, windowHeight?: number) {
  const pixels = { width: Math.round(size.width * scaleFactor), height: Math.round(size.height * scaleFactor) };
  const windowed = windowHeight !== undefined;
  const { width, height } = windowed ? fitWidescreen(pixels) : pixels;
  const atHeight = (h: number) => ({ width: Math.round(width * h / height), height: h });
  const heights = [720, 900, 1080, 1440, 1800, 2160].filter(h => h < height);
  if (height >= 720) heights.push(height);
  const automatic = windowed ? Math.min(height, Math.max(720, Math.round(windowHeight * scaleFactor))) : height;
  const selected = heights.includes(preferred) ? preferred : 0;
  return { automatic: atHeight(automatic), options: heights.map(atHeight), selected };
}
