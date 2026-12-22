// The choreography of the top bar. The phone menu and
// the desktop section dropdowns read the same numbers, so both open in the same rhythm.
export const GROUP_AT = 140, GROUP_STEP = 26, GROUP_DUR = 170; // group rows: first at 140 ms, then every 26 ms
export const LINK_AT = 280, LINK_STEP = 26, LINK_DUR = 150; // pages of the open group
export const FOOT_AT = 340, FOOT_DUR = 160; // the menu footer

/** Inline style of a row that wipes in at `at` ms into the opening and lasts `dur` ms. */
export const timing = (at: number, dur: number) => `--t: ${at}ms; --dur: ${dur}ms;`;
