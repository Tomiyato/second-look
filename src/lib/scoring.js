/**
 * Embryo scoring and ambiguity rule, ported from the course simulation
 * (sim/edge/edge_app.py, Edge.ranking(); sim/SPEC.md section 6).
 *
 *   s = Σ μ·α·h / Σ μ·α          α: image 0.7, clinical 0.2, culture 0.1
 *   u = 0.03 + 0.15 · (embryos without a valid image / cohort size)
 *            + 0.05 · (culture input says: incubator stale or alarm active)
 *   Δ = gap between the top two scores;   ambiguous when Δ < u
 *
 * Scores are rounded to 4 decimals before Δ is taken, and Δ and u are rounded
 * to 4 decimals, exactly as the Python code does (round half-even on the
 * exact binary value). The image, clinical and culture scores h are inputs:
 * this module does not analyse images.
 *
 * Differences from the course code, both for data the course never produced:
 *  - clinical data can be missing (μ_clinical = 0); the course always had it.
 *  - if an embryo has no valid data at all its score is null; the cohort is
 *    then reported as `insufficient` and ambiguous, and Δ is null.
 *
 * Incident flags from incubator alarms (Function 2) are NOT an input here.
 * The `culture.stale` / `culture.alarmActive` fields describe the culture
 * data summary itself, as in the course edge.
 *
 * Pure: no I/O, no Forge imports.
 */

export const ALPHA = Object.freeze({ image: 0.7, clinical: 0.2, culture: 0.1 });
export const U_BASE = 0.03;
export const U_MISSING = 0.15;
export const U_INCUBATOR = 0.05;
const EPS = 1e-12; // the course compares delta < u - 1e-12

/** A data-type score is valid when it is a finite number in [0, 1]. */
export function isValidScore(h) {
  return typeof h === 'number' && Number.isFinite(h) && h >= 0 && h <= 1;
}

/**
 * Python's round(x, 4). A tie at the 5th decimal is exactly representable in
 * binary only when x·32 is an odd integer (x = (2k+1)/20000 is dyadic only
 * if 625 divides 2k+1); those ties go to the even neighbour. Every other
 * value is rounded on its exact binary value by toFixed.
 */
export function roundHalfEven4(x) {
  if (!Number.isFinite(x)) return x;
  const x32 = x * 32; // exact: power-of-two scaling
  if (Number.isInteger(x32) && Math.abs(x32 % 2) === 1) {
    const scaled = x * 10000; // exactly k + 0.5 for these values
    const lo = Math.floor(scaled);
    const n = lo % 2 === 0 ? lo : lo + 1;
    return n / 10000;
  }
  return Number(x.toFixed(4));
}

function compareIds(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * @param {object} cohort
 * @param {number|null} cohort.hClinical  clinical score for the patient, or null if missing
 * @param {{h:number|null, stale?:boolean, alarmActive?:boolean}|null} cohort.culture
 * @param {{id:string, hImage:number|null}[]} cohort.embryos
 */
export function scoreCohort(cohort) {
  const embryos = Array.isArray(cohort?.embryos) ? cohort.embryos : [];
  const culture = cohort?.culture ?? null;
  const muClinical = isValidScore(cohort?.hClinical) ? 1 : 0;
  const hClinical = muClinical ? cohort.hClinical : 0;
  const cultureStale = culture?.stale === true;
  const muCulture = culture && !cultureStale && isValidScore(culture.h) ? 1 : 0;
  const hCulture = muCulture ? culture.h : 0;
  const incubatorFlag = cultureStale || culture?.alarmActive === true;

  const rows = embryos.map((e) => {
    const muImage = isValidScore(e.hImage) ? 1 : 0;
    const hImage = muImage ? e.hImage : 0;
    // Same association order as the Python expression, so floats match bit for bit.
    const num = ALPHA.image * muImage * hImage + ALPHA.clinical * muClinical * hClinical
      + ALPHA.culture * muCulture * hCulture;
    const den = ALPHA.image * muImage + ALPHA.clinical * muClinical + ALPHA.culture * muCulture;
    const missing = [];
    if (!muImage) missing.push('image');
    if (!muClinical) missing.push('clinical');
    if (!muCulture) missing.push('culture');
    return {
      id: String(e.id),
      score: den > 0 ? roundHalfEven4(num / den) : null,
      mu: { image: muImage, clinical: muClinical, culture: muCulture },
      missing,
    };
  });

  rows.sort((a, b) => {
    if (a.score === null && b.score === null) return compareIds(a.id, b.id);
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    if (a.score !== b.score) return b.score - a.score;
    return compareIds(a.id, b.id);
  });

  const n = rows.length;
  const missingImages = embryos.filter((e) => !isValidScore(e.hImage)).map((e) => String(e.id));
  const uParts = {
    base: U_BASE,
    missingImages: n ? (U_MISSING * missingImages.length) / n : 0,
    incubator: U_INCUBATOR * (incubatorFlag ? 1 : 0),
  };
  const u = roundHalfEven4(U_BASE + (n ? (U_MISSING * missingImages.length) / n : 0)
    + U_INCUBATOR * (incubatorFlag ? 1 : 0));

  const insufficient = n === 0 || rows.some((r) => r.score === null);
  let delta;
  let ambiguous;
  if (n === 0) {
    delta = null;
    ambiguous = true;
  } else if (n < 2) {
    delta = insufficient ? null : 1.0;
    ambiguous = insufficient;
  } else if (insufficient) {
    delta = null;
    ambiguous = true;
  } else {
    delta = roundHalfEven4(rows[0].score - rows[1].score);
    ambiguous = delta < u - EPS;
  }

  return {
    ranking: rows,
    delta,
    u,
    uParts: {
      base: uParts.base,
      missingImages: roundHalfEven4(uParts.missingImages),
      incubator: uParts.incubator,
    },
    ambiguous,
    insufficient,
    missingImages,
    incubatorFlag,
    clinicalMissing: !muClinical,
    cultureMissing: !muCulture,
  };
}
