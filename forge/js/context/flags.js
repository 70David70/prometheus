// forge/js/context/flags.js — tiny shared state between the turn end (main.js) and the prompt (sections.js).
let due = false, asks = 0;
export const isMemoryDue = () => due;
export function setMemoryDue(v) { due = !!v; asks = 0; }
// Called after each typed message sent while memory is due. Gives up after 3 asks.
export function noteMemoryAsked() { if (!due) return; asks++; if (asks >= 3) { due = false; asks = 0; } }