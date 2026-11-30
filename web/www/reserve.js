// The guests declare a 2 GiB maximum on every shared memory they import, and a browser must
// reserve a shared memory's maximum up front, because a shared buffer cannot move once it is
// made. A phone's renderer refuses the sum of those reservations and kills the image that asks
// last (projects/clai/2026-11-29-penelope-on-android-memory-wall). Each image gets a ceiling
// here instead: growing past it fails as `memory.grow` should, which ends that program and
// leaves the machine running.
export const CEILING_MIB = 256;
const PAGES_PER_MIB = 16;
const CEILING_PAGES = CEILING_MIB * PAGES_PER_MIB;

// `descriptor` with its maximum no larger than `ceilingPages`, and never below the initial size
// the guest asked for. A memory that is not shared, or that asks for no more than the ceiling,
// is the descriptor itself.
export function bounded(descriptor, ceilingPages = CEILING_PAGES) {
  const { initial, maximum, shared } = descriptor;
  if (!shared || maximum === undefined || maximum <= ceilingPages) return descriptor;
  return { ...descriptor, maximum: Math.max(initial, ceilingPages) };
}

// Makes `webAssembly`'s Memory the one the machine's guests are made with. Wasmer's JS backend
// tells an instance's exports apart with `instanceof WebAssembly.Memory`, so the replacement
// answers for the engine's own memories too.
export function reserve(webAssembly, ceilingPages = CEILING_PAGES) {
  const Native = webAssembly.Memory;
  const Reserved = class extends Native {
    constructor(descriptor) {
      super(bounded(descriptor, ceilingPages));
    }
  };
  Object.defineProperty(Reserved, Symbol.hasInstance, { value: (value) => value instanceof Native });
  webAssembly.Memory = Reserved;
  return Reserved;
}