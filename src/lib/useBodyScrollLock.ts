import { useEffect } from 'react';

let activeLocks = 0;
let savedScrollY = 0;
let prevHtmlOverflow = '';
let prevBodyOverflow = '';
let prevBodyPosition = '';
let prevBodyTop = '';
let prevBodyLeft = '';
let prevBodyRight = '';
let prevBodyWidth = '';

/**
 * Bulletproof ref-counted scroll lock for modals, bottom sheets, and custom pickers.
 * Pins body at the current scroll offset so neither touch drags nor wheel events
 * can scroll the underlying page on Android WebView or desktop browsers.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;

    if (activeLocks === 0) {
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      const htmlStyle = document.documentElement.style;
      const bodyStyle = document.body.style;

      prevHtmlOverflow = htmlStyle.overflow;
      prevBodyOverflow = bodyStyle.overflow;
      prevBodyPosition = bodyStyle.position;
      prevBodyTop = bodyStyle.top;
      prevBodyLeft = bodyStyle.left;
      prevBodyRight = bodyStyle.right;
      prevBodyWidth = bodyStyle.width;

      htmlStyle.overflow = 'hidden';
      bodyStyle.overflow = 'hidden';
      bodyStyle.position = 'fixed';
      bodyStyle.top = `-${savedScrollY}px`;
      bodyStyle.left = '0';
      bodyStyle.right = '0';
      bodyStyle.width = '100%';
    }
    activeLocks += 1;

    return () => {
      activeLocks = Math.max(0, activeLocks - 1);
      if (activeLocks === 0) {
        const htmlStyle = document.documentElement.style;
        const bodyStyle = document.body.style;

        htmlStyle.overflow = prevHtmlOverflow;
        bodyStyle.overflow = prevBodyOverflow;
        bodyStyle.position = prevBodyPosition;
        bodyStyle.top = prevBodyTop;
        bodyStyle.left = prevBodyLeft;
        bodyStyle.right = prevBodyRight;
        bodyStyle.width = prevBodyWidth;

        window.scrollTo(0, savedScrollY);
      }
    };
  }, [locked]);
}
