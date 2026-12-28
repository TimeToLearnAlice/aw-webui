// What Firefox reports instead of the real time zone while privacy.resistFingerprinting is on
// (LibreWolf turns it on by default): "Atlantic/Reykjavik", or "UTC" in older versions.
const REPORTED_INSTEAD = ['Atlantic/Reykjavik', 'UTC'];

/**
 * True when the browser hides the user's time zone from this page, so that every time here is in
 * UTC and days start and end at the wrong hour.
 *
 * The name alone could be the truth (Iceland). The same setting also reports the size of the page
 * as the size of the window and of the screen, which otherwise happens only in full screen.
 */
export function browserHidesTimezone(win: Window = window): boolean {
  return (
    /\bFirefox\//.test(win.navigator.userAgent) &&
    REPORTED_INSTEAD.includes(Intl.DateTimeFormat().resolvedOptions().timeZone) &&
    [win.screen.width, win.outerWidth].every(width => width === win.innerWidth) &&
    [win.screen.height, win.outerHeight].every(height => height === win.innerHeight)
  );
}

/**
 * The value for privacy.resistFingerprinting.exemptedDomains that makes this page show local time.
 * It has both names of this computer: whoever follows the advice at one address and later opens
 * the other would otherwise replace the first with the second.
 */
export function exemptedDomains(hostname: string): string {
  // Firefox compares IPv6 addresses without their brackets.
  const host = hostname.replace(/^\[|\]$/g, '');
  return [...new Set(['localhost', '127.0.0.1', host])].join(',');
}
