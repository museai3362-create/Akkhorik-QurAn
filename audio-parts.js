// Bengali literal audio availability (v3.52.38).
// Only the two new voice sets are used, each complete for all 6236 ayahs:
//   male   -> audio/bn-helio-noecho92/SSSVVV.mp3
//   female -> audio/bn-aria-noecho92/SSSVVV.mp3
// One file per ayah, no split parts, no old folders.
window.BN_AUDIO_PARTS = {};
window.hasBnNoecho92Audio = (s, a) => s >= 1 && s <= 114 && a >= 1;
