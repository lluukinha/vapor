export interface NativeGamepad {
  id: number;
  name: string;
  vendor: number;
  product: number;
  // W3C standard button/axis order, normalized by SDL rather than the browser.
  buttons: number[];
  axes: number[];
}

export interface NativeInputState {
  available: boolean;
  active: boolean;
  controllers: NativeGamepad[];
  error?: string;
}
