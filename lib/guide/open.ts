// How the rest of the site reaches the guide: by event, so nothing has to import it.
export const OPEN_GUIDE = "lb:open-guide";
export const GUIDE_GO = "lb:guide-go";
export const openGuide = () => { window.dispatchEvent(new Event(OPEN_GUIDE)); };
/** Ask the guide to move to a page. It checks the address itself. */
export const guideGo = (href: string) => { window.dispatchEvent(new CustomEvent(GUIDE_GO, { detail: href })); };
