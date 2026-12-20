// Preload installs desktopBridge before web code runs, so module-load detection is reliable.
export const isElectron = typeof window !== "undefined" && window.desktopBridge !== undefined;

export const rakazoDesktopUrl = isElectron ? import.meta.env.RAKAZO_DESKTOP_URL : undefined;
export const rakazoOrigin =
  !isElectron || rakazoDesktopUrl ? import.meta.env.VITE_RAKAZO_ORIGIN?.trim() : undefined;
