// GENERADO por scripts/glass-css.mjs desde ../vidrio.entrada.css (Tailwind v4). No editar a mano:
// `npm run glass:css` lo regenera y src/__tests__/studio-glass-base.spec.ts falla si queda viejo.
export const HOJA_VIDRIO = String.raw`
@layer properties;
:where(.s-vidrio) {
  --color-red-400: #F87171;
  --color-red-600: oklch(57.7% 0.245 27.325);
  --color-neutral-300: #D4D4D8;
  --color-neutral-400: oklch(70.8% 0 none);
  --color-neutral-500: oklch(55.6% 0 none);
  --color-neutral-600: oklch(43.9% 0 none);
  --color-neutral-700: oklch(37.1% 0 none);
  --color-neutral-800: #18181B;
  --color-neutral-900: #09090B;
  --color-black: #000;
  --color-white: #FAFAFA;
  --spacing: 0.25rem;
  --container-xl: 36rem;
  --text-xs: 0.75rem;
  --text-xs--line-height: calc(1 / 0.75);
  --text-sm: 0.875rem;
  --text-sm--line-height: calc(1.25 / 0.875);
  --text-base: 1rem;
  --text-base--line-height: calc(1.5 / 1);
  --text-lg: 1.125rem;
  --text-lg--line-height: calc(1.75 / 1.125);
  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --tracking-wide: 0.025em;
  --leading-snug: 1.375;
  --leading-relaxed: 1.625;
  --radius-md: var(--s-r-sm);
  --radius-lg: var(--s-r-sm);
  --radius-xl: var(--s-r-md);
  --radius-2xl: var(--s-r-md);
  --radius-3xl: var(--s-r-lg);
  --ease-out: cubic-bezier(0, 0, 0.2, 1);
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
  --blur-md: 12px;
  --default-transition-duration: 150ms;
  --default-transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
}
:is(.\@container):where(.s-vidrio, .s-vidrio *) {
  container-type: inline-size;
}
:is(.pointer-events-none):where(.s-vidrio, .s-vidrio *) {
  pointer-events: none;
}
:is(.invisible):where(.s-vidrio, .s-vidrio *) {
  visibility: hidden;
}
:is(.visible):where(.s-vidrio, .s-vidrio *) {
  visibility: visible;
}
:is(.sr-only):where(.s-vidrio, .s-vidrio *) {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border-width: 0;
}
:is(.absolute):where(.s-vidrio, .s-vidrio *) {
  position: absolute;
}
:is(.fixed):where(.s-vidrio, .s-vidrio *) {
  position: fixed;
}
:is(.relative):where(.s-vidrio, .s-vidrio *) {
  position: relative;
}
:is(.sticky):where(.s-vidrio, .s-vidrio *) {
  position: sticky;
}
:is(.inset-0):where(.s-vidrio, .s-vidrio *) {
  inset: 0px;
}
:is(.inset-x-0):where(.s-vidrio, .s-vidrio *) {
  inset-inline: 0px;
}
:is(.start-0):where(.s-vidrio, .s-vidrio *) {
  inset-inline-start: calc(var(--spacing) * 0);
}
:is(.-top-1\.5):where(.s-vidrio, .s-vidrio *) {
  top: calc(var(--spacing) * -1.5);
}
:is(.top-0):where(.s-vidrio, .s-vidrio *) {
  top: 0px;
}
:is(.top-1):where(.s-vidrio, .s-vidrio *) {
  top: var(--spacing);
}
:is(.top-1\/2):where(.s-vidrio, .s-vidrio *) {
  top: calc(1 / 2 * 100%);
}
:is(.-right-px):where(.s-vidrio, .s-vidrio *) {
  right: -1px;
}
:is(.right-0):where(.s-vidrio, .s-vidrio *) {
  right: 0px;
}
:is(.bottom-0):where(.s-vidrio, .s-vidrio *) {
  bottom: 0px;
}
:is(.-left-1\.5):where(.s-vidrio, .s-vidrio *) {
  left: calc(var(--spacing) * -1.5);
}
:is(.isolate):where(.s-vidrio, .s-vidrio *) {
  isolation: isolate;
}
:is(.-z-10):where(.s-vidrio, .s-vidrio *) {
  z-index: calc(10 * -1);
}
:is(.z-10):where(.s-vidrio, .s-vidrio *) {
  z-index: 10;
}
:is(.z-20):where(.s-vidrio, .s-vidrio *) {
  z-index: 20;
}
:is(.z-\[1\]):where(.s-vidrio, .s-vidrio *) {
  z-index: 1;
}
:is(.z-\[calc\(100-var\(--glass-toast-index\,var\(--toast-index\)\)\)\]):where(.s-vidrio, .s-vidrio *) {
  z-index: calc(100 - var(--glass-toast-index,var(--toast-index)));
}
:is(.col-start-1):where(.s-vidrio, .s-vidrio *) {
  grid-column-start: 1;
}
:is(.row-start-1):where(.s-vidrio, .s-vidrio *) {
  grid-row-start: 1;
}
:is(.container):where(.s-vidrio, .s-vidrio *) {
  width: 100%;
  @media (width >= 40rem) {
    max-width: 40rem;
  }
  @media (width >= 48rem) {
    max-width: 48rem;
  }
  @media (width >= 64rem) {
    max-width: 64rem;
  }
  @media (width >= 80rem) {
    max-width: 80rem;
  }
  @media (width >= 96rem) {
    max-width: 96rem;
  }
}
:is(.m-0):where(.s-vidrio, .s-vidrio *) {
  margin: 0px;
}
:is(.-mx-1\.5):where(.s-vidrio, .s-vidrio *) {
  margin-inline: calc(var(--spacing) * -1.5);
}
:is(.mx-0\.5):where(.s-vidrio, .s-vidrio *) {
  margin-inline: calc(var(--spacing) * 0.5);
}
:is(.mx-2\.5):where(.s-vidrio, .s-vidrio *) {
  margin-inline: calc(var(--spacing) * 2.5);
}
:is(.mx-3\.5):where(.s-vidrio, .s-vidrio *) {
  margin-inline: calc(var(--spacing) * 3.5);
}
:is(.mx-4):where(.s-vidrio, .s-vidrio *) {
  margin-inline: calc(var(--spacing) * 4);
}
:is(.my-0\.5):where(.s-vidrio, .s-vidrio *) {
  margin-block: calc(var(--spacing) * 0.5);
}
:is(.my-1):where(.s-vidrio, .s-vidrio *) {
  margin-block: var(--spacing);
}
:is(.mt-1):where(.s-vidrio, .s-vidrio *) {
  margin-top: var(--spacing);
}
:is(.mt-2):where(.s-vidrio, .s-vidrio *) {
  margin-top: calc(var(--spacing) * 2);
}
:is(.mt-3):where(.s-vidrio, .s-vidrio *) {
  margin-top: calc(var(--spacing) * 3);
}
:is(.-ml-2):where(.s-vidrio, .s-vidrio *) {
  margin-left: calc(var(--spacing) * -2);
}
:is(.ml-auto):where(.s-vidrio, .s-vidrio *) {
  margin-left: auto;
}
:is(.block):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(.contents):where(.s-vidrio, .s-vidrio *) {
  display: contents;
}
:is(.flex):where(.s-vidrio, .s-vidrio *) {
  display: flex;
}
:is(.flex\!):where(.s-vidrio, .s-vidrio *) {
  display: flex !important;
}
:is(.grid):where(.s-vidrio, .s-vidrio *) {
  display: grid;
}
:is(.hidden):where(.s-vidrio, .s-vidrio *) {
  display: none;
}
:is(.inline):where(.s-vidrio, .s-vidrio *) {
  display: inline;
}
:is(.inline-flex):where(.s-vidrio, .s-vidrio *) {
  display: inline-flex;
}
:is(.size-2):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 2);
  height: calc(var(--spacing) * 2);
}
:is(.size-2\.5):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 2.5);
  height: calc(var(--spacing) * 2.5);
}
:is(.size-3):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 3);
  height: calc(var(--spacing) * 3);
}
:is(.size-4):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 4);
  height: calc(var(--spacing) * 4);
}
:is(.size-5):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 5);
  height: calc(var(--spacing) * 5);
}
:is(.size-5\.5):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 5.5);
  height: calc(var(--spacing) * 5.5);
}
:is(.size-6):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 6);
  height: calc(var(--spacing) * 6);
}
:is(.size-7):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 7);
  height: calc(var(--spacing) * 7);
}
:is(.size-9\!):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 9) !important;
  height: calc(var(--spacing) * 9) !important;
}
:is(.size-12):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 12);
  height: calc(var(--spacing) * 12);
}
:is(.size-44):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 44);
  height: calc(var(--spacing) * 44);
}
:is(.size-\[18px\]):where(.s-vidrio, .s-vidrio *) {
  width: 18px;
  height: 18px;
}
:is(.size-full):where(.s-vidrio, .s-vidrio *) {
  width: 100%;
  height: 100%;
}
:is(.h-\(--toast-front-height\)):where(.s-vidrio, .s-vidrio *) {
  height: var(--toast-front-height);
}
:is(.h-0):where(.s-vidrio, .s-vidrio *) {
  height: 0px;
}
:is(.h-3\.5):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 3.5);
}
:is(.h-4):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 4);
}
:is(.h-5):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 5);
}
:is(.h-7):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 7);
}
:is(.h-8):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 8);
}
:is(.h-9):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 9);
}
:is(.h-10):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 10);
}
:is(.h-10\!):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 10) !important;
}
:is(.h-11):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 11);
}
:is(.h-12):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 12);
}
:is(.h-14):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 14);
}
:is(.h-16):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--spacing) * 16);
}
:is(.h-\[calc\(var\(--glass-toast-open\)\*var\(--toast-height\)\+\(1-var\(--glass-toast-open\)\)\*var\(--toast-front-height\)\)\]):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--glass-toast-open) * var(--toast-height) + (1 - var(--glass-toast-open)) * var(--toast-front-height));
}
:is(.h-full):where(.s-vidrio, .s-vidrio *) {
  height: 100%;
}
:is(.h-px):where(.s-vidrio, .s-vidrio *) {
  height: 1px;
}
:is(.max-h-72):where(.s-vidrio, .s-vidrio *) {
  max-height: calc(var(--spacing) * 72);
}
:is(.max-h-\[min\(20rem\,60vh\)\]):where(.s-vidrio, .s-vidrio *) {
  max-height: min(20rem, 60vh);
}
:is(.min-h-11):where(.s-vidrio, .s-vidrio *) {
  min-height: calc(var(--spacing) * 11);
}
:is(.min-h-12):where(.s-vidrio, .s-vidrio *) {
  min-height: calc(var(--spacing) * 12);
}
:is(.min-h-14):where(.s-vidrio, .s-vidrio *) {
  min-height: calc(var(--spacing) * 14);
}
:is(.w-0):where(.s-vidrio, .s-vidrio *) {
  width: 0px;
}
:is(.w-12):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 12);
}
:is(.w-16):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 16);
}
:is(.w-44):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 44);
}
:is(.w-56):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 56);
}
:is(.w-64):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 64);
}
:is(.w-72):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 72);
}
:is(.w-80):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 80);
}
:is(.w-96):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 96);
}
:is(.w-\[min\(22\.5rem\,calc\(100vw-2rem\)\)\]):where(.s-vidrio, .s-vidrio *) {
  width: min(22.5rem, calc(100vw - 2rem));
}
:is(.w-fit):where(.s-vidrio, .s-vidrio *) {
  width: fit-content;
}
:is(.w-full):where(.s-vidrio, .s-vidrio *) {
  width: 100%;
}
:is(.w-max):where(.s-vidrio, .s-vidrio *) {
  width: max-content;
}
:is(.w-px):where(.s-vidrio, .s-vidrio *) {
  width: 1px;
}
:is(.max-w-\[min\(25rem\,100cqw-5rem\)\]):where(.s-vidrio, .s-vidrio *) {
  max-width: min(25rem, 100cqw - 5rem);
}
:is(.max-w-full):where(.s-vidrio, .s-vidrio *) {
  max-width: 100%;
}
:is(.max-w-xl):where(.s-vidrio, .s-vidrio *) {
  max-width: var(--container-xl);
}
:is(.min-w-0):where(.s-vidrio, .s-vidrio *) {
  min-width: 0px;
}
:is(.min-w-7):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 7);
}
:is(.min-w-8):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 8);
}
:is(.min-w-10):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 10);
}
:is(.min-w-10\!):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 10) !important;
}
:is(.min-w-44):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 44);
}
:is(.min-w-52):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 52);
}
:is(.min-w-56):where(.s-vidrio, .s-vidrio *) {
  min-width: calc(var(--spacing) * 56);
}
:is(.flex-1):where(.s-vidrio, .s-vidrio *) {
  flex: 1;
}
:is(.shrink):where(.s-vidrio, .s-vidrio *) {
  flex-shrink: 1;
}
:is(.shrink-0):where(.s-vidrio, .s-vidrio *) {
  flex-shrink: 0;
}
:is(.grow):where(.s-vidrio, .s-vidrio *) {
  flex-grow: 1;
}
:is(.origin-\(--transform-origin\)):where(.s-vidrio, .s-vidrio *) {
  transform-origin: var(--transform-origin);
}
:is(.origin-bottom):where(.s-vidrio, .s-vidrio *) {
  transform-origin: bottom;
}
:is(.origin-left):where(.s-vidrio, .s-vidrio *) {
  transform-origin: 0;
}
:is(.-translate-y-1\/2):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(calc(1 / 2 * 100%) * -1);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(.translate-y-2):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(var(--spacing) * 2);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(.\[translate\:var\(--toast-swipe-x\,0px\)_calc\(var\(--y\)\+var\(--toast-swipe-y\,0px\)\)\]):where(.s-vidrio, .s-vidrio *) {
  translate: var(--toast-swipe-x,0px) calc(var(--y) + var(--toast-swipe-y,0px));
}
:is(.scale-90):where(.s-vidrio, .s-vidrio *) {
  --tw-scale-x: 90%;
  --tw-scale-y: 90%;
  --tw-scale-z: 90%;
  scale: var(--tw-scale-x) var(--tw-scale-y);
}
:is(.scale-100):where(.s-vidrio, .s-vidrio *) {
  --tw-scale-x: 100%;
  --tw-scale-y: 100%;
  --tw-scale-z: 100%;
  scale: var(--tw-scale-x) var(--tw-scale-y);
}
:is(.\[scale\:calc\(1-\(1-var\(--glass-toast-open\)\)\*var\(--glass-toast-index\,var\(--toast-index\)\)\*0\.05\)\]):where(.s-vidrio, .s-vidrio *) {
  scale: calc(1 - (1 - var(--glass-toast-open)) * var(--glass-toast-index,var(--toast-index)) * 0.05);
}
:is(.scale-\[\.4\]):where(.s-vidrio, .s-vidrio *) {
  scale: .4;
}
:is(.transform):where(.s-vidrio, .s-vidrio *) {
  transform: var(--tw-rotate-x, ) var(--tw-rotate-y, ) var(--tw-rotate-z, ) var(--tw-skew-x, ) var(--tw-skew-y, );
}
:is(.cursor-pointer):where(.s-vidrio, .s-vidrio *) {
  cursor: pointer;
}
:is(.cursor-text):where(.s-vidrio, .s-vidrio *) {
  cursor: text;
}
:is(.\[touch-action\:manipulation\]):where(.s-vidrio, .s-vidrio *) {
  touch-action: manipulation;
}
:is(.touch-manipulation):where(.s-vidrio, .s-vidrio *) {
  touch-action: manipulation;
}
:is(.resize):where(.s-vidrio, .s-vidrio *) {
  resize: both;
}
:is(.\[scrollbar-width\:none\]):where(.s-vidrio, .s-vidrio *) {
  scrollbar-width: none;
}
:is(.flex-col):where(.s-vidrio, .s-vidrio *) {
  flex-direction: column;
}
:is(.flex-wrap):where(.s-vidrio, .s-vidrio *) {
  flex-wrap: wrap;
}
:is(.place-items-center):where(.s-vidrio, .s-vidrio *) {
  place-items: center;
}
:is(.items-center):where(.s-vidrio, .s-vidrio *) {
  align-items: center;
}
:is(.items-start):where(.s-vidrio, .s-vidrio *) {
  align-items: flex-start;
}
:is(.items-stretch):where(.s-vidrio, .s-vidrio *) {
  align-items: stretch;
}
:is(.justify-between):where(.s-vidrio, .s-vidrio *) {
  justify-content: space-between;
}
:is(.justify-center):where(.s-vidrio, .s-vidrio *) {
  justify-content: center;
}
:is(.justify-start\!):where(.s-vidrio, .s-vidrio *) {
  justify-content: flex-start !important;
}
:is(.justify-items-center):where(.s-vidrio, .s-vidrio *) {
  justify-items: center;
}
:is(.gap-0\!):where(.s-vidrio, .s-vidrio *) {
  gap: 0px !important;
}
:is(.gap-0\.5):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 0.5);
}
:is(.gap-1):where(.s-vidrio, .s-vidrio *) {
  gap: var(--spacing);
}
:is(.gap-1\.5):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 1.5);
}
:is(.gap-2):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 2);
}
:is(.gap-2\.5):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 2.5);
}
:is(.gap-3):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 3);
}
:is(.gap-4):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 4);
}
:is(.gap-\[inherit\]):where(.s-vidrio, .s-vidrio *) {
  gap: inherit;
}
:is(:where(.space-y-4 > :not(:last-child))):where(.s-vidrio, .s-vidrio *) {
  --tw-space-y-reverse: 0;
  margin-block-start: calc(calc(var(--spacing) * 4) * var(--tw-space-y-reverse));
  margin-block-end: calc(calc(var(--spacing) * 4) * calc(1 - var(--tw-space-y-reverse)));
}
:is(.gap-x-2):where(.s-vidrio, .s-vidrio *) {
  column-gap: calc(var(--spacing) * 2);
}
:is(.self-center):where(.s-vidrio, .s-vidrio *) {
  align-self: center;
}
:is(.self-start):where(.s-vidrio, .s-vidrio *) {
  align-self: flex-start;
}
:is(.self-stretch):where(.s-vidrio, .s-vidrio *) {
  align-self: stretch;
}
:is(.justify-self-start):where(.s-vidrio, .s-vidrio *) {
  justify-self: flex-start;
}
:is(.truncate):where(.s-vidrio, .s-vidrio *) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:is(.overflow-hidden):where(.s-vidrio, .s-vidrio *) {
  overflow: hidden;
}
:is(.overflow-visible):where(.s-vidrio, .s-vidrio *) {
  overflow: visible;
}
:is(.overflow-visible\!):where(.s-vidrio, .s-vidrio *) {
  overflow: visible !important;
}
:is(.overflow-x-auto):where(.s-vidrio, .s-vidrio *) {
  overflow-x: auto;
}
:is(.overflow-y-auto):where(.s-vidrio, .s-vidrio *) {
  overflow-y: auto;
}
:is(.overscroll-contain):where(.s-vidrio, .s-vidrio *) {
  overscroll-behavior: contain;
}
:is(.rounded):where(.s-vidrio, .s-vidrio *) {
  border-radius: 0.25rem;
}
:is(.rounded-2xl):where(.s-vidrio, .s-vidrio *) {
  border-radius: var(--radius-2xl);
}
:is(.rounded-3xl):where(.s-vidrio, .s-vidrio *) {
  border-radius: var(--radius-3xl);
}
:is(.rounded-\[5px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 5px;
}
:is(.rounded-\[16px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 16px;
}
:is(.rounded-\[18px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 18px;
}
:is(.rounded-\[20px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 20px;
}
:is(.rounded-\[22px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 22px;
}
:is(.rounded-\[24px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 24px;
}
:is(.rounded-\[28px\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 28px;
}
:is(.rounded-\[inherit\]):where(.s-vidrio, .s-vidrio *) {
  border-radius: inherit;
}
:is(.rounded-full):where(.s-vidrio, .s-vidrio *) {
  border-radius: calc(infinity * 1px);
}
:is(.rounded-lg):where(.s-vidrio, .s-vidrio *) {
  border-radius: var(--radius-lg);
}
:is(.rounded-md):where(.s-vidrio, .s-vidrio *) {
  border-radius: var(--radius-md);
}
:is(.rounded-none):where(.s-vidrio, .s-vidrio *) {
  border-radius: 0;
}
:is(.rounded-xl):where(.s-vidrio, .s-vidrio *) {
  border-radius: var(--radius-xl);
}
:is(.rounded-t-2xl):where(.s-vidrio, .s-vidrio *) {
  border-top-left-radius: var(--radius-2xl);
  border-top-right-radius: var(--radius-2xl);
}
:is(.border):where(.s-vidrio, .s-vidrio *) {
  border-style: var(--tw-border-style);
  border-width: 1px;
}
:is(.border-0):where(.s-vidrio, .s-vidrio *) {
  border-style: var(--tw-border-style);
  border-width: 0px;
}
:is(.border-b):where(.s-vidrio, .s-vidrio *) {
  border-bottom-style: var(--tw-border-style);
  border-bottom-width: 1px;
}
:is(.border-black\/8):where(.s-vidrio, .s-vidrio *) {
  border-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    border-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
:is(.border-black\/10):where(.s-vidrio, .s-vidrio *) {
  border-color: color-mix(in srgb, var(--s-fg) 10%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    border-color: color-mix(in oklab, var(--s-fg) 10%, transparent);
  }
}
:is(.border-transparent):where(.s-vidrio, .s-vidrio *) {
  border-color: transparent;
}
:is(.bg-\[\#CE2C3C1F\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-error-bg);
}
:is(.bg-\[var\(--s-error\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-error);
}
:is(.bg-\[var\(--s-error-bg\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-error-bg);
}
:is(.bg-\[var\(--s-lens\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-lens);
}
:is(.bg-\[var\(--s-primary\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-primary);
}
:is(.bg-\[var\(--s-surface\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
}
:is(.bg-\[var\(--s-surface-2\)\]):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface-2);
}
:is(.bg-black\/\[0\.05\]):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-fg) 5%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-fg) 5%, transparent);
  }
}
:is(.bg-current):where(.s-vidrio, .s-vidrio *) {
  background-color: currentcolor;
}
:is(.bg-current\/10):where(.s-vidrio, .s-vidrio *) {
  background-color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, currentcolor 10%, transparent);
  }
}
:is(.bg-current\/15):where(.s-vidrio, .s-vidrio *) {
  background-color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, currentcolor 15%, transparent);
  }
}
:is(.bg-transparent):where(.s-vidrio, .s-vidrio *) {
  background-color: transparent;
}
:is(.bg-white):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
}
:is(.bg-white\/\(--glass-accordion-tint\)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-accordion-tint), transparent);
  }
}
:is(.bg-white\/\(--glass-card-tint\)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-card-tint), transparent);
  }
}
:is(.bg-white\/\(--glass-toast-tint\)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-toast-tint), transparent);
  }
}
:is(.bg-white\/60):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-surface) 60%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) 60%, transparent);
  }
}
:is(.bg-white\/70):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-surface) 70%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) 70%, transparent);
  }
}
:is(.p-0):where(.s-vidrio, .s-vidrio *) {
  padding: 0px;
}
:is(.p-0\.5):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 0.5);
}
:is(.p-1):where(.s-vidrio, .s-vidrio *) {
  padding: var(--spacing);
}
:is(.p-1\.5):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 1.5);
}
:is(.p-2\!):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 2) !important;
}
:is(.p-4):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 4);
}
:is(.p-5):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 5);
}
:is(.p-7):where(.s-vidrio, .s-vidrio *) {
  padding: calc(var(--spacing) * 7);
}
:is(.p-\[3px\]\!):where(.s-vidrio, .s-vidrio *) {
  padding: 3px !important;
}
:is(.px-0):where(.s-vidrio, .s-vidrio *) {
  padding-inline: 0px;
}
:is(.px-0\!):where(.s-vidrio, .s-vidrio *) {
  padding-inline: 0px !important;
}
:is(.px-1\!):where(.s-vidrio, .s-vidrio *) {
  padding-inline: var(--spacing) !important;
}
:is(.px-2):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 2);
}
:is(.px-2\.5):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 2.5);
}
:is(.px-2\.5\!):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 2.5) !important;
}
:is(.px-3):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 3);
}
:is(.px-3\.5):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 3.5);
}
:is(.px-3\.5\!):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 3.5) !important;
}
:is(.px-4):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 4);
}
:is(.px-4\!):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 4) !important;
}
:is(.px-4\.5):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 4.5);
}
:is(.px-5):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 5);
}
:is(.px-6):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 6);
}
:is(.px-8):where(.s-vidrio, .s-vidrio *) {
  padding-inline: calc(var(--spacing) * 8);
}
:is(.py-0\.5):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 0.5);
}
:is(.py-1\.5):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 1.5);
}
:is(.py-2\.5):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 2.5);
}
:is(.py-3):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 3);
}
:is(.py-3\.5):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 3.5);
}
:is(.py-6):where(.s-vidrio, .s-vidrio *) {
  padding-block: calc(var(--spacing) * 6);
}
:is(.ps-3\.5):where(.s-vidrio, .s-vidrio *) {
  padding-inline-start: calc(var(--spacing) * 3.5);
}
:is(.ps-\[var\(--glass-gap\,0\.5em\)\]):where(.s-vidrio, .s-vidrio *) {
  padding-inline-start: var(--glass-gap,0.5em);
}
:is(.pe-8):where(.s-vidrio, .s-vidrio *) {
  padding-inline-end: calc(var(--spacing) * 8);
}
:is(.pt-1):where(.s-vidrio, .s-vidrio *) {
  padding-top: var(--spacing);
}
:is(.pt-2):where(.s-vidrio, .s-vidrio *) {
  padding-top: calc(var(--spacing) * 2);
}
:is(.pt-2\.5):where(.s-vidrio, .s-vidrio *) {
  padding-top: calc(var(--spacing) * 2.5);
}
:is(.pt-3):where(.s-vidrio, .s-vidrio *) {
  padding-top: calc(var(--spacing) * 3);
}
:is(.pr-1):where(.s-vidrio, .s-vidrio *) {
  padding-right: var(--spacing);
}
:is(.pr-1\.5):where(.s-vidrio, .s-vidrio *) {
  padding-right: calc(var(--spacing) * 1.5);
}
:is(.pr-2\.5):where(.s-vidrio, .s-vidrio *) {
  padding-right: calc(var(--spacing) * 2.5);
}
:is(.pr-3):where(.s-vidrio, .s-vidrio *) {
  padding-right: calc(var(--spacing) * 3);
}
:is(.pr-4):where(.s-vidrio, .s-vidrio *) {
  padding-right: calc(var(--spacing) * 4);
}
:is(.pb-1):where(.s-vidrio, .s-vidrio *) {
  padding-bottom: var(--spacing);
}
:is(.pb-2\.5):where(.s-vidrio, .s-vidrio *) {
  padding-bottom: calc(var(--spacing) * 2.5);
}
:is(.pl-2):where(.s-vidrio, .s-vidrio *) {
  padding-left: calc(var(--spacing) * 2);
}
:is(.pl-4):where(.s-vidrio, .s-vidrio *) {
  padding-left: calc(var(--spacing) * 4);
}
:is(.pl-5):where(.s-vidrio, .s-vidrio *) {
  padding-left: calc(var(--spacing) * 5);
}
:is(.pl-6):where(.s-vidrio, .s-vidrio *) {
  padding-left: calc(var(--spacing) * 6);
}
:is(.text-center):where(.s-vidrio, .s-vidrio *) {
  text-align: center;
}
:is(.text-left):where(.s-vidrio, .s-vidrio *) {
  text-align: left;
}
:is(.text-base):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-base);
  line-height: var(--tw-leading, var(--text-base--line-height));
}
:is(.text-lg):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-lg);
  line-height: var(--tw-leading, var(--text-lg--line-height));
}
:is(.text-sm):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-sm);
  line-height: var(--tw-leading, var(--text-sm--line-height));
}
:is(.text-sm\!):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-sm) !important;
  line-height: var(--tw-leading, var(--text-sm--line-height)) !important;
}
:is(.text-xs):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-xs);
  line-height: var(--tw-leading, var(--text-xs--line-height));
}
:is(.text-\[13px\]):where(.s-vidrio, .s-vidrio *) {
  font-size: 13px;
}
:is(.text-\[15px\]):where(.s-vidrio, .s-vidrio *) {
  font-size: 15px;
}
:is(.text-\[16px\]):where(.s-vidrio, .s-vidrio *) {
  font-size: 16px;
}
:is(.leading-4):where(.s-vidrio, .s-vidrio *) {
  --tw-leading: calc(var(--spacing) * 4);
  line-height: calc(var(--spacing) * 4);
}
:is(.leading-5):where(.s-vidrio, .s-vidrio *) {
  --tw-leading: calc(var(--spacing) * 5);
  line-height: calc(var(--spacing) * 5);
}
:is(.leading-relaxed):where(.s-vidrio, .s-vidrio *) {
  --tw-leading: var(--leading-relaxed);
  line-height: var(--leading-relaxed);
}
:is(.leading-snug):where(.s-vidrio, .s-vidrio *) {
  --tw-leading: var(--leading-snug);
  line-height: var(--leading-snug);
}
:is(.font-medium):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-medium);
  font-weight: var(--font-weight-medium);
}
:is(.font-medium\!):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-medium) !important;
  font-weight: var(--font-weight-medium) !important;
}
:is(.font-normal):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-normal);
  font-weight: var(--font-weight-normal);
}
:is(.font-semibold):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-semibold);
  font-weight: var(--font-weight-semibold);
}
:is(.font-semibold\!):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-semibold) !important;
  font-weight: var(--font-weight-semibold) !important;
}
:is(.tracking-\[0\.02em\]):where(.s-vidrio, .s-vidrio *) {
  --tw-tracking: 0.02em;
  letter-spacing: 0.02em;
}
:is(.tracking-wide):where(.s-vidrio, .s-vidrio *) {
  --tw-tracking: var(--tracking-wide);
  letter-spacing: var(--tracking-wide);
}
:is(.text-pretty):where(.s-vidrio, .s-vidrio *) {
  text-wrap: pretty;
}
:is(.whitespace-nowrap):where(.s-vidrio, .s-vidrio *) {
  white-space: nowrap;
}
:is(.whitespace-pre):where(.s-vidrio, .s-vidrio *) {
  white-space: pre;
}
:is(.text-\[\#A12D39\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-error-fg);
}
:is(.text-\[var\(--s-error-fg\)\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-error-fg);
}
:is(.text-\[var\(--s-error-on\)\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-error-on);
}
:is(.text-\[var\(--s-fg\)\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg);
}
:is(.text-\[var\(--s-fg-2\)\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-2);
}
:is(.text-\[var\(--s-on-primary\)\]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-on-primary);
}
:is(.text-current\/50):where(.s-vidrio, .s-vidrio *) {
  color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    color: color-mix(in oklab, currentcolor 50%, transparent);
  }
}
:is(.text-current\/70):where(.s-vidrio, .s-vidrio *) {
  color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    color: color-mix(in oklab, currentcolor 70%, transparent);
  }
}
:is(.text-inherit):where(.s-vidrio, .s-vidrio *) {
  color: inherit;
}
:is(.text-neutral-500):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-3);
}
:is(.text-neutral-600):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-2);
}
:is(.text-neutral-900):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg);
}
:is(.lowercase):where(.s-vidrio, .s-vidrio *) {
  text-transform: lowercase;
}
:is(.uppercase):where(.s-vidrio, .s-vidrio *) {
  text-transform: uppercase;
}
:is(.opacity-0):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(.opacity-20):where(.s-vidrio, .s-vidrio *) {
  opacity: 20%;
}
:is(.opacity-50):where(.s-vidrio, .s-vidrio *) {
  opacity: 50%;
}
:is(.opacity-55):where(.s-vidrio, .s-vidrio *) {
  opacity: 55%;
}
:is(.opacity-60):where(.s-vidrio, .s-vidrio *) {
  opacity: 60%;
}
:is(.opacity-70):where(.s-vidrio, .s-vidrio *) {
  opacity: 70%;
}
:is(.opacity-100):where(.s-vidrio, .s-vidrio *) {
  opacity: 100%;
}
:is(.shadow):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 1px 3px 0 var(--tw-shadow-color, rgb(0 0 0 / 0.1)), 0 1px 2px -1px var(--tw-shadow-color, rgb(0 0 0 / 0.1));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.shadow-\[0_0_0_0\.5px_rgb\(0_0_0\/0\.12\)\,0_2px_6px_rgb\(0_0_0\/0\.12\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 0 0 0.5px var(--tw-shadow-color, rgb(0 0 0/0.12)), 0 2px 6px var(--tw-shadow-color, rgb(0 0 0/0.12));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.shadow-\[0_1px_2px_rgb\(0_0_0\/0\.05\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 1px 2px var(--tw-shadow-color, rgb(0 0 0/0.05));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.shadow-\[0_10px_30px_rgb\(0_0_0\/0\.1\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 10px 30px var(--tw-shadow-color, rgb(0 0 0/0.1));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.shadow-sm):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 1px 3px 0 var(--tw-shadow-color, rgb(0 0 0 / 0.1)), 0 1px 2px -1px var(--tw-shadow-color, rgb(0 0 0 / 0.1));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.ring):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-shadow: var(--tw-ring-inset, ) 0 0 0 calc(1px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.ring-1):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-shadow: var(--tw-ring-inset, ) 0 0 0 calc(1px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.ring-black\/8):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    --tw-ring-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
:is(.outline):where(.s-vidrio, .s-vidrio *) {
  outline-style: var(--tw-outline-style);
  outline-width: 1px;
}
:is(.blur):where(.s-vidrio, .s-vidrio *) {
  --tw-blur: blur(8px);
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(.blur-\[6px\]):where(.s-vidrio, .s-vidrio *) {
  --tw-blur: blur(6px);
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(.blur-none):where(.s-vidrio, .s-vidrio *) {
  --tw-blur:  ;
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(.filter):where(.s-vidrio, .s-vidrio *) {
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(.backdrop-blur-\(--glass-accordion-blur\)):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-blur: blur(var(--glass-accordion-blur));
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.backdrop-blur-\(--glass-card-blur\)):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-blur: blur(var(--glass-card-blur));
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.backdrop-blur-\(--glass-toast-blur\)):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-blur: blur(var(--glass-toast-blur));
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.backdrop-blur-\[3px\]):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-blur: blur(3px);
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.backdrop-blur-md):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-blur: blur(var(--blur-md));
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.backdrop-saturate-150):where(.s-vidrio, .s-vidrio *) {
  --tw-backdrop-saturate: saturate(150%);
  -webkit-backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
  backdrop-filter: var(--tw-backdrop-blur, ) var(--tw-backdrop-brightness, ) var(--tw-backdrop-contrast, ) var(--tw-backdrop-grayscale, ) var(--tw-backdrop-hue-rotate, ) var(--tw-backdrop-invert, ) var(--tw-backdrop-opacity, ) var(--tw-backdrop-saturate, ) var(--tw-backdrop-sepia, );
}
:is(.transition):where(.s-vidrio, .s-vidrio *) {
  transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to, opacity, box-shadow, transform, translate, scale, rotate, filter, -webkit-backdrop-filter, backdrop-filter, display, content-visibility, overlay, pointer-events;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[background-color\,scale\,opacity\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: background-color,scale,opacity;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[opacity\,filter\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity,filter;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[opacity\,scale\,filter\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity,scale,filter;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[opacity\,scale\,visibility\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity,scale,visibility;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[opacity\,scale\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity,scale;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[opacity\,translate\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity,translate;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[padding\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: padding;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[translate\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: translate;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[visibility\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: visibility;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[width\,opacity\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: width,opacity;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-\[width\]):where(.s-vidrio, .s-vidrio *) {
  transition-property: width;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-colors):where(.s-vidrio, .s-vidrio *) {
  transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-opacity):where(.s-vidrio, .s-vidrio *) {
  transition-property: opacity;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.transition-transform):where(.s-vidrio, .s-vidrio *) {
  transition-property: transform, translate, scale, rotate;
  transition-timing-function: var(--tw-ease, var(--default-transition-timing-function));
  transition-duration: var(--tw-duration, var(--default-transition-duration));
}
:is(.delay-100):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 100ms;
}
:is(.delay-150):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 150ms;
}
:is(.delay-\[150ms\,150ms\,0s\]):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 150ms,150ms,0s;
}
:is(.delay-\[200ms\,200ms\,0s\]):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 200ms,200ms,0s;
}
:is(.duration-150):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 150ms;
  transition-duration: 150ms;
}
:is(.duration-200):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 200ms;
  transition-duration: 200ms;
}
:is(.duration-300):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 300ms;
  transition-duration: 300ms;
}
:is(.duration-400):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 400ms;
  transition-duration: 400ms;
}
:is(.duration-700):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 700ms;
  transition-duration: 700ms;
}
:is(.duration-\[150ms\,150ms\,0s\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 150ms,150ms,0s;
  transition-duration: 150ms,150ms,0s;
}
:is(.duration-\[250ms\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 250ms;
  transition-duration: 250ms;
}
:is(.duration-\[300ms\,300ms\,0s\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 300ms,300ms,0s;
  transition-duration: 300ms,300ms,0s;
}
:is(.duration-\[320ms\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 320ms;
  transition-duration: 320ms;
}
:is(.duration-\[400ms\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 400ms;
  transition-duration: 400ms;
}
:is(.duration-\[450ms\]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 450ms;
  transition-duration: 450ms;
}
:is(.ease-\[cubic-bezier\(\.2\,\.8\,\.2\,1\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: cubic-bezier(.2,.8,.2,1);
  transition-timing-function: cubic-bezier(.2,.8,.2,1);
}
:is(.ease-\[cubic-bezier\(0\.4\,0\,0\.6\,1\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: cubic-bezier(0.4,0,0.6,1);
  transition-timing-function: cubic-bezier(0.4,0,0.6,1);
}
:is(.ease-\[cubic-bezier\(0\.22\,1\,0\.36\,1\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: cubic-bezier(0.22,1,0.36,1);
  transition-timing-function: cubic-bezier(0.22,1,0.36,1);
}
:is(.ease-\[cubic-bezier\(0\.23\,1\,0\.32\,1\)\]):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: cubic-bezier(0.23,1,0.32,1);
  transition-timing-function: cubic-bezier(0.23,1,0.32,1);
}
:is(.ease-in-out):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: var(--ease-in-out);
  transition-timing-function: var(--ease-in-out);
}
:is(.ease-out):where(.s-vidrio, .s-vidrio *) {
  --tw-ease: var(--ease-out);
  transition-timing-function: var(--ease-out);
}
:is(.\[contain\:layout\]):where(.s-vidrio, .s-vidrio *) {
  contain: layout;
}
:is(.outline-none):where(.s-vidrio, .s-vidrio *) {
  --tw-outline-style: none;
  outline-style: none;
}
:is(.select-none):where(.s-vidrio, .s-vidrio *) {
  -webkit-user-select: none;
  user-select: none;
}
:is(.\[--glass-toast-after\:max\(0\,var\(--glass-toast-count\,var\(--toast-count\)\)-1-var\(--glass-toast-index\,var\(--toast-index\)\)\)\]):where(.s-vidrio, .s-vidrio *) {
  --glass-toast-after: max(0, var(--glass-toast-count,var(--toast-count)) - 1 - var(--glass-toast-index,var(--toast-index)));
}
:is(.\[--y\:calc\(-1\*\(var\(--glass-toast-open\)\*\(var\(--glass-toast-stack\,var\(--toast-stack-height\)\)-var\(--glass-toast-offset\,var\(--toast-offset\)\)-var\(--toast-height\,0px\)\+var\(--glass-toast-after\)\*var\(--glass-toast-gap\)\)\+\(1-var\(--glass-toast-open\)\)\*var\(--glass-toast-after\)\*10px\)\)\]):where(.s-vidrio, .s-vidrio *) {
  --y: calc(-1 * (var(--glass-toast-open) * (var(--glass-toast-stack,var(--toast-stack-height)) - var(--glass-toast-offset,var(--toast-offset)) - var(--toast-height,0px) + var(--glass-toast-after) * var(--glass-toast-gap)) + (1 - var(--glass-toast-open)) * var(--glass-toast-after) * 10px));
}
:is(.\[--y\:calc\(var\(--glass-toast-open\)\*\(var\(--glass-toast-offset\,var\(--toast-offset\)\)\+var\(--glass-toast-index\,var\(--toast-index\)\)\*var\(--glass-toast-gap\)\+var\(--glass-toast-head\)\)\+\(1-var\(--glass-toast-open\)\)\*var\(--glass-toast-index\,var\(--toast-index\)\)\*10px\)\]):where(.s-vidrio, .s-vidrio *) {
  --y: calc(var(--glass-toast-open) * (var(--glass-toast-offset,var(--toast-offset)) + var(--glass-toast-index,var(--toast-index)) * var(--glass-toast-gap) + var(--glass-toast-head)) + (1 - var(--glass-toast-open)) * var(--glass-toast-index,var(--toast-index)) * 10px);
}
:is(.\[-webkit-tap-highlight-color\:transparent\]):where(.s-vidrio, .s-vidrio *) {
  -webkit-tap-highlight-color: transparent;
}
:is(.\[grid-area\:1\/1\]):where(.s-vidrio, .s-vidrio *) {
  grid-area: 1/1;
}
:is(.\[interpolate-size\:numeric-only\]):where(.s-vidrio, .s-vidrio *) {
  interpolate-size: numeric-only;
}
:is(.\[position-try-fallbacks\:none\]\!):where(.s-vidrio, .s-vidrio *) {
  position-try-fallbacks: none !important;
}
:is(.\[transition\:translate_\.45s_cubic-bezier\(\.22\,1\,\.36\,1\)\,scale_\.45s_cubic-bezier\(\.22\,1\,\.36\,1\)\,height_\.45s_cubic-bezier\(\.22\,1\,\.36\,1\)\,opacity_\.25s_ease-out\]):where(.s-vidrio, .s-vidrio *) {
  transition: translate .45s cubic-bezier(.22,1,.36,1),scale .45s cubic-bezier(.22,1,.36,1),height .45s cubic-bezier(.22,1,.36,1),opacity .25s ease-out;
}
@media (hover: hover) {
  :is(:is(:where(.group\/toast):hover .group-hover\/toast\:opacity-100)):where(.s-vidrio, .s-vidrio *) {
    opacity: 100%;
  }
}
:is(:is(:where(.group\/toast):focus-visible .group-focus-visible\/toast\:opacity-100)):where(.s-vidrio, .s-vidrio *) {
  opacity: 100%;
}
:is(:is(:where(.group\/toast):has(:is(:focus-visible)) .group-has-\[\:focus-visible\]\/toast\:opacity-100)):where(.s-vidrio, .s-vidrio *) {
  opacity: 100%;
}
:is(:is(:where(.group\/toaster):has(:is([data-glass-toast][data-glass-tone=dark])) .group-has-\[\[data-glass-toast\]\[data-glass-tone\=dark\]\]\/toaster\:text-white)):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-white);
}
:is(:is(:where(.group\/toaster):has(:is([data-glass-toast][data-glass-tone=light])) .group-has-\[\[data-glass-toast\]\[data-glass-tone\=light\]\]\/toaster\:text-neutral-900)):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-neutral-900);
}
:is(:is(:where(.group\/trigger)[aria-expanded="true"] .group-aria-expanded\/trigger\:rotate-180)):where(.s-vidrio, .s-vidrio *) {
  rotate: 180deg;
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:translate-y-4)):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(var(--spacing) * 4);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:opacity-0)):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:blur-\[2px\])):where(.s-vidrio, .s-vidrio *) {
  --tw-blur: blur(2px);
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:delay-0)):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 0ms;
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:duration-150)):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 150ms;
  transition-duration: 150ms;
}
:is(:is(:where(.group\/panel)[data-closed] .group-data-\[closed\]\/panel\:duration-\[120ms\])):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 120ms;
  transition-duration: 120ms;
}
:is(:is(:where(.group\/toast)[data-ending-style] .group-data-\[ending-style\]\/toast\:invisible\!)):where(.s-vidrio, .s-vidrio *) {
  visibility: hidden !important;
}
:is(:is(:where(.group\/toast)[data-glass-tone="dark"] .group-data-\[glass-tone\=dark\]\/toast\:bg-neutral-800)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--color-neutral-800);
}
:is(:is(:where(.group\/toast)[data-glass-tone="dark"] .group-data-\[glass-tone\=dark\]\/toast\:text-neutral-300)):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-neutral-300);
}
:is(:is(:where(.group\/toast)[data-glass-tone="dark"] .group-data-\[glass-tone\=dark\]\/toast\:shadow-\[0_0_0_0\.5px_rgb\(255_255_255\/0\.2\)\,0_2px_6px_rgb\(0_0_0\/0\.3\)\])):where(.s-vidrio, .s-vidrio *) {
  --tw-shadow: 0 0 0 0.5px var(--tw-shadow-color, rgb(255 255 255/0.2)), 0 2px 6px var(--tw-shadow-color, rgb(0 0 0/0.3));
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:invisible)):where(.s-vidrio, .s-vidrio *) {
  visibility: hidden;
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:absolute)):where(.s-vidrio, .s-vidrio *) {
  position: absolute;
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:start-0)):where(.s-vidrio, .s-vidrio *) {
  inset-inline-start: calc(var(--spacing) * 0);
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:top-0)):where(.s-vidrio, .s-vidrio *) {
  top: 0px;
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:scale-90)):where(.s-vidrio, .s-vidrio *) {
  --tw-scale-x: 90%;
  --tw-scale-y: 90%;
  --tw-scale-z: 90%;
  scale: var(--tw-scale-x) var(--tw-scale-y);
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:opacity-0)):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:delay-\[0s\,0s\,150ms\])):where(.s-vidrio, .s-vidrio *) {
  transition-delay: 0s,0s,150ms;
}
:is(:is(:where(.group\/item)[data-open] .group-data-\[open\]\/item\:duration-\[150ms\,150ms\,0s\])):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 150ms,150ms,0s;
  transition-duration: 150ms,150ms,0s;
}
:is(:is(:where(.group\/panel)[data-starting-style] .group-data-\[starting-style\]\/panel\:translate-y-4)):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(var(--spacing) * 4);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(:is(:where(.group\/panel)[data-starting-style] .group-data-\[starting-style\]\/panel\:opacity-0)):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(:is(:where(.group\/panel)[data-starting-style] .group-data-\[starting-style\]\/panel\:blur-\[2px\])):where(.s-vidrio, .s-vidrio *) {
  --tw-blur: blur(2px);
  filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
}
:is(:is(:where(.group\/toast)[data-type="error"] .group-data-\[type\=error\]\/toast\:block)):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(:is(:where(.group\/toast)[data-type="info"] .group-data-\[type\=info\]\/toast\:block)):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(:is(:where(.group\/toast)[data-type="loading"] .group-data-\[type\=loading\]\/toast\:block)):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(:is(:where(.group\/toast)[data-type="success"] .group-data-\[type\=success\]\/toast\:block)):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(:is(:where(.group\/toast)[data-type="warning"] .group-data-\[type\=warning\]\/toast\:block)):where(.s-vidrio, .s-vidrio *) {
  display: block;
}
:is(:is(:where(.group\/toast):is(:not([data-front])) .group-\[\:not\(\[data-front\]\)\]\/toast\:\[visibility\:var\(--glass-toast-behind\)\])):where(.s-vidrio, .s-vidrio *) {
  visibility: var(--glass-toast-behind);
}
:is(:is(:where(.group\/toast):is(:not([data-front])) .group-\[\:not\(\[data-front\]\)\]\/toast\:opacity-\(--glass-toast-open\))):where(.s-vidrio, .s-vidrio *) {
  opacity: var(--glass-toast-open);
}
:is(:is(:where(.group\/toast):is(:not([data-front])) .group-\[\:not\(\[data-front\]\)\]\/toast\:\[transition-delay\:calc\(\(1-var\(--glass-toast-open\)\)\*300ms\)\])):where(.s-vidrio, .s-vidrio *) {
  transition-delay: calc((1 - var(--glass-toast-open)) * 300ms);
}
:is(.placeholder\:font-normal):where(.s-vidrio, .s-vidrio *)::placeholder {
  --tw-font-weight: var(--font-weight-normal);
  font-weight: var(--font-weight-normal);
}
:is(.placeholder\:text-current\/50):where(.s-vidrio, .s-vidrio *)::placeholder {
  color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    color: color-mix(in oklab, currentcolor 50%, transparent);
  }
}
:is(.placeholder\:text-transparent):where(.s-vidrio, .s-vidrio *)::placeholder {
  color: transparent;
}
:is(.after\:absolute):where(.s-vidrio, .s-vidrio *)::after {
  content: var(--tw-content);
  position: absolute;
}
:is(.after\:-inset-1):where(.s-vidrio, .s-vidrio *)::after {
  content: var(--tw-content);
  inset: calc(var(--spacing) * -1);
}
:is(.first\:rounded-t-\[18px\]:first-child):where(.s-vidrio, .s-vidrio *) {
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
}
:is(.last\:rounded-b-\[18px\]:last-child):where(.s-vidrio, .s-vidrio *) {
  border-bottom-right-radius: 18px;
  border-bottom-left-radius: 18px;
}
@media (hover: hover) {
  :is(.hover\:bg-current\/15:hover):where(.s-vidrio, .s-vidrio *) {
    background-color: currentcolor;
  }
  @supports (color: color-mix(in lab, red, red)) {
    :is(.hover\:bg-current\/15:hover):where(.s-vidrio, .s-vidrio *) {
      background-color: color-mix(in oklab, currentcolor 15%, transparent);
    }
  }
  :is(.hover\:text-\[var\(--s-fg\)\]:hover):where(.s-vidrio, .s-vidrio *) {
    color: var(--s-fg);
  }
  :is(.hover\:text-neutral-900:hover):where(.s-vidrio, .s-vidrio *) {
    color: var(--s-fg);
  }
  :is(.hover\:underline:hover):where(.s-vidrio, .s-vidrio *) {
    text-decoration-line: underline;
  }
  :is(.hover\:opacity-100:hover):where(.s-vidrio, .s-vidrio *) {
    opacity: 100%;
  }
  :is(:is(:where(.group\/toast)[data-glass-tone="dark"] .group-data-\[glass-tone\=dark\]\/toast\:hover\:text-white):hover):where(.s-vidrio, .s-vidrio *) {
    color: var(--color-white);
  }
}
:is(.focus-visible\:ring-2:focus-visible):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-shadow: var(--tw-ring-inset, ) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);
  box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
}
:is(.focus-visible\:ring-\[\#3291FF\]:focus-visible):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-color: var(--s-fg);
}
:is(.focus-visible\:ring-offset-2:focus-visible):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-offset-width: 2px;
  --tw-ring-offset-shadow: var(--tw-ring-inset, ) 0 0 0 var(--tw-ring-offset-width) var(--tw-ring-offset-color);
}
:is(.focus-visible\:outline-2:focus-visible):where(.s-vidrio, .s-vidrio *) {
  outline-style: var(--tw-outline-style);
  outline-width: 2px;
}
:is(.focus-visible\:-outline-offset-2:focus-visible):where(.s-vidrio, .s-vidrio *) {
  outline-offset: calc(2px * -1);
}
:is(.focus-visible\:outline-offset-2:focus-visible):where(.s-vidrio, .s-vidrio *) {
  outline-offset: 2px;
}
:is(.focus-visible\:outline-\[\#3291FF\]:focus-visible):where(.s-vidrio, .s-vidrio *) {
  outline-color: var(--s-fg);
}
:is(.active\:scale-\[0\.92\]:active):where(.s-vidrio, .s-vidrio *) {
  scale: 0.92;
}
:is(.active\:scale-\[0\.97\]:active):where(.s-vidrio, .s-vidrio *) {
  scale: 0.97;
}
:is(.disabled\:pointer-events-none:disabled):where(.s-vidrio, .s-vidrio *) {
  pointer-events: none;
}
:is(.disabled\:cursor-not-allowed:disabled):where(.s-vidrio, .s-vidrio *) {
  cursor: not-allowed;
}
:is(.disabled\:opacity-40:disabled):where(.s-vidrio, .s-vidrio *) {
  opacity: 40%;
}
:is(.has-\[input\:disabled\]\:cursor-not-allowed:has(:is(input:disabled))):where(.s-vidrio, .s-vidrio *) {
  cursor: not-allowed;
}
:is(.has-\[input\:disabled\]\:opacity-40:has(:is(input:disabled))):where(.s-vidrio, .s-vidrio *) {
  opacity: 40%;
}
:is(.has-\[\+\[data-open\]\]\:rounded-b-\[18px\]:has( + [data-open])):where(.s-vidrio, .s-vidrio *) {
  border-bottom-right-radius: 18px;
  border-bottom-left-radius: 18px;
}
:is(.aria-disabled\:pointer-events-none[aria-disabled="true"]):where(.s-vidrio, .s-vidrio *) {
  pointer-events: none;
}
:is(.aria-disabled\:opacity-40[aria-disabled="true"]):where(.s-vidrio, .s-vidrio *) {
  opacity: 40%;
}
:is(.data-\[arriving\]\:\[transition\:opacity_\.2s_ease-out_var\(--glass-toast-wait\)\,scale_var\(--glass-toast-time\,\.6s\)_var\(--glass-toast-spring\,linear\(0\,0\.094\,0\.303\,0\.54\,0\.752\,0\.914\,1\.02\,1\.076\,1\.094\,1\.089\,1\.07\,1\.048\,1\.027\,1\.011\,1\,0\.993\,0\.991\,0\.991\,0\.993\,0\.995\,1\)\)_var\(--glass-toast-wait\)\,translate_\.45s_cubic-bezier\(\.22\,1\,\.36\,1\)\,height_\.45s_cubic-bezier\(\.22\,1\,\.36\,1\)\][data-arriving]):where(.s-vidrio, .s-vidrio *) {
  transition: opacity .2s ease-out var(--glass-toast-wait),scale var(--glass-toast-time,.6s) var(--glass-toast-spring,linear(0,0.094,0.303,0.54,0.752,0.914,1.02,1.076,1.094,1.089,1.07,1.048,1.027,1.011,1,0.993,0.991,0.991,0.993,0.995,1)) var(--glass-toast-wait),translate .45s cubic-bezier(.22,1,.36,1),height .45s cubic-bezier(.22,1,.36,1);
}
:is(.data-\[closed\]\:not-\[\[hidden\=until-found\]\]\:invisible[data-closed]:not(:is([hidden=until-found]))):where(.s-vidrio, .s-vidrio *) {
  visibility: hidden;
}
:is(.data-\[destructive\]\:text-red-600[data-destructive]):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-error-fg);
}
:is(:is(:where(.group\/glass)[data-glass-tone="dark"] .group-data-\[glass-tone\=dark\]\/glass\:data-\[destructive\]\:text-red-400)[data-destructive]):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-red-400);
}
:is(.data-\[disabled\]\:cursor-not-allowed[data-disabled]):where(.s-vidrio, .s-vidrio *) {
  cursor: not-allowed;
}
:is(.data-\[disabled\]\:no-underline[data-disabled]):where(.s-vidrio, .s-vidrio *) {
  text-decoration-line: none;
}
:is(.data-\[disabled\]\:opacity-40[data-disabled]):where(.s-vidrio, .s-vidrio *) {
  opacity: 40%;
}
:is(.data-\[ending-style\]\:scale-\[0\.97\][data-ending-style]):where(.s-vidrio, .s-vidrio *) {
  scale: 0.97;
}
:is(.data-\[ending-style\]\:opacity-0[data-ending-style]):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(.data-\[ending-style\]\:duration-100[data-ending-style]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 100ms;
  transition-duration: 100ms;
}
:is(.data-\[ending-style\]\:\[transition\:opacity_var\(--glass-toast-leave\,\.15s\)_ease-out\,scale_var\(--glass-toast-leave\,\.15s\)_ease-out\,translate_\.3s_cubic-bezier\(\.32\,\.72\,0\,1\)\][data-ending-style]):where(.s-vidrio, .s-vidrio *) {
  transition: opacity var(--glass-toast-leave,.15s) ease-out,scale var(--glass-toast-leave,.15s) ease-out,translate .3s cubic-bezier(.32,.72,0,1);
}
:is(.data-\[front\]\:h-\(--toast-height\)[data-front]):where(.s-vidrio, .s-vidrio *) {
  height: var(--toast-height);
}
:is(.data-\[glass-tone\=dark\]\:text-white[data-glass-tone="dark"]):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-white);
}
:is(.data-\[glass-tone\=light\]\:text-neutral-900[data-glass-tone="light"]):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-neutral-900);
}
:is(.data-\[highlighted\]\:bg-black\/8[data-highlighted]):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
:is(.data-\[highlighted\]\:bg-current\/10[data-highlighted]):where(.s-vidrio, .s-vidrio *) {
  background-color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, currentcolor 10%, transparent);
  }
}
:is(.data-\[listed\]\:h-\[calc\(var\(--toast-stack-height\)\+\(var\(--toast-count\)-1\)\*var\(--glass-toast-gap\)\+var\(--glass-toast-head\)\)\][data-listed]):where(.s-vidrio, .s-vidrio *) {
  height: calc(var(--toast-stack-height) + (var(--toast-count) - 1) * var(--glass-toast-gap) + var(--glass-toast-head));
}
:is(.data-\[open\]\:relative[data-open]):where(.s-vidrio, .s-vidrio *) {
  position: relative;
}
:is(.data-\[open\]\:my-\[10px\][data-open]):where(.s-vidrio, .s-vidrio *) {
  margin-block: 10px;
}
:is(.data-\[open\]\:rounded-\[18px\][data-open]):where(.s-vidrio, .s-vidrio *) {
  border-radius: 18px;
}
:is(.data-\[open\]\:bg-current\/10[data-open]):where(.s-vidrio, .s-vidrio *) {
  background-color: currentcolor;
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, currentcolor 10%, transparent);
  }
}
:is(.data-\[pending\]\:opacity-60[data-pending]):where(.s-vidrio, .s-vidrio *) {
  opacity: 60%;
}
:is(.data-\[selected\]\:font-semibold[data-selected]):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-semibold);
  font-weight: var(--font-weight-semibold);
}
:is(.data-\[shown\]\:scale-100[data-shown]):where(.s-vidrio, .s-vidrio *) {
  --tw-scale-x: 100%;
  --tw-scale-y: 100%;
  --tw-scale-z: 100%;
  scale: var(--tw-scale-x) var(--tw-scale-y);
}
:is(.data-\[shown\]\:opacity-100[data-shown]):where(.s-vidrio, .s-vidrio *) {
  opacity: 100%;
}
:is(.data-\[shown\]\:duration-\[250ms\,150ms\][data-shown]):where(.s-vidrio, .s-vidrio *) {
  --tw-duration: 250ms,150ms;
  transition-duration: 250ms,150ms;
}
:is(.data-\[side\=bottom\]\:-translate-y-1\/2[data-side="bottom"]):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(calc(1 / 2 * 100%) * -1);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(.data-\[side\=bottom\]\:\[transform\:translateY\(calc\(var\(--anchor-height\)\*-0\.5\)\)\][data-side="bottom"]):where(.s-vidrio, .s-vidrio *) {
  transform: translateY(calc(var(--anchor-height) * -0.5));
}
:is(.data-\[side\=bottom\]\:\[transform\:translateY\(calc\(var\(--anchor-height\)\*-1\)\)\][data-side="bottom"]):where(.s-vidrio, .s-vidrio *) {
  transform: translateY(calc(var(--anchor-height) * -1));
}
:is(.data-\[side\=top\]\:translate-y-1\/2[data-side="top"]):where(.s-vidrio, .s-vidrio *) {
  --tw-translate-y: calc(1 / 2 * 100%);
  translate: var(--tw-translate-x) var(--tw-translate-y);
}
:is(.data-\[side\=top\]\:\[transform\:translateY\(calc\(var\(--anchor-height\)\*0\.5\)\)\][data-side="top"]):where(.s-vidrio, .s-vidrio *) {
  transform: translateY(calc(var(--anchor-height) * 0.5));
}
:is(.data-\[side\=top\]\:\[transform\:translateY\(var\(--anchor-height\)\)\][data-side="top"]):where(.s-vidrio, .s-vidrio *) {
  transform: translateY(var(--anchor-height));
}
:is(.data-\[starting-style\]\:scale-\[0\.97\][data-starting-style]):where(.s-vidrio, .s-vidrio *) {
  scale: 0.97;
}
:is(.data-\[starting-style\]\:opacity-0[data-starting-style]):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is(.data-\[starting-style\]\:\[transition\:none\][data-starting-style]):where(.s-vidrio, .s-vidrio *) {
  transition: none;
}
:is(.data-\[starting-style\]\:data-\[front\]\:\[scale\:var\(--glass-toast-from\,0\.8\)\][data-starting-style][data-front]):where(.s-vidrio, .s-vidrio *) {
  scale: var(--glass-toast-from,0.8);
}
:is(.data-\[ending-style\]\:data-\[swipe-direction\=down\]\:\[translate\:0_calc\(var\(--y\)\+100\%\)\][data-ending-style][data-swipe-direction="down"]):where(.s-vidrio, .s-vidrio *) {
  translate: 0 calc(var(--y) + 100%);
}
:is(.data-\[ending-style\]\:data-\[swipe-direction\=left\]\:\[translate\:-110\%_var\(--y\)\][data-ending-style][data-swipe-direction="left"]):where(.s-vidrio, .s-vidrio *) {
  translate: -110% var(--y);
}
:is(.data-\[ending-style\]\:data-\[swipe-direction\=right\]\:\[translate\:110\%_var\(--y\)\][data-ending-style][data-swipe-direction="right"]):where(.s-vidrio, .s-vidrio *) {
  translate: 110% var(--y);
}
:is(.data-\[ending-style\]\:data-\[swipe-direction\=up\]\:\[translate\:0_calc\(var\(--y\)-100\%\)\][data-ending-style][data-swipe-direction="up"]):where(.s-vidrio, .s-vidrio *) {
  translate: 0 calc(var(--y) - 100%);
}
:is(.data-\[swiping\]\:\[transition\:none\][data-swiping]):where(.s-vidrio, .s-vidrio *) {
  transition: none;
}
@media (prefers-reduced-motion: no-preference) {
  :is(:is(:where(.group\/toast)[data-ending-style] .motion-safe\:group-data-\[ending-style\]\/toast\:\[filter\:blur\(var\(--glass-toast-leave-blur\,10px\)\)\])):where(.s-vidrio, .s-vidrio *) {
    filter: blur(var(--glass-toast-leave-blur,10px));
  }
  :is(:is(:where(.group\/toast)[data-ending-style] .motion-safe\:group-data-\[ending-style\]\/toast\:\[transition\:filter_var\(--glass-toast-leave\,\.15s\)_linear\(0\.2\,0\.55\,0\.8\,0\.93\,1\)\])):where(.s-vidrio, .s-vidrio *) {
    transition: filter var(--glass-toast-leave,.15s) linear(0.2,0.55,0.8,0.93,1);
  }
  :is(.motion-safe\:data-\[ending-style\]\:\[scale\:calc\(\(1-\(1-var\(--glass-toast-open\)\)\*var\(--glass-toast-index\,var\(--toast-index\)\)\*0\.05\)\*var\(--glass-toast-leave-scale\,1\.03\)\)\][data-ending-style]):where(.s-vidrio, .s-vidrio *) {
    scale: calc((1 - (1 - var(--glass-toast-open)) * var(--glass-toast-index,var(--toast-index)) * 0.05) * var(--glass-toast-leave-scale,1.03));
  }
}
@media (prefers-reduced-motion: reduce) {
  :is(.motion-reduce\:scale-100):where(.s-vidrio, .s-vidrio *) {
    --tw-scale-x: 100%;
    --tw-scale-y: 100%;
    --tw-scale-z: 100%;
    scale: var(--tw-scale-x) var(--tw-scale-y);
  }
  :is(.motion-reduce\:scale-100\!):where(.s-vidrio, .s-vidrio *) {
    --tw-scale-x: 100% !important;
    --tw-scale-y: 100% !important;
    --tw-scale-z: 100% !important;
    scale: var(--tw-scale-x) var(--tw-scale-y) !important;
  }
  :is(.motion-reduce\:blur-none):where(.s-vidrio, .s-vidrio *) {
    --tw-blur:  ;
    filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, );
  }
  :is(.motion-reduce\:blur-none\!):where(.s-vidrio, .s-vidrio *) {
    --tw-blur:   !important;
    filter: var(--tw-blur, ) var(--tw-brightness, ) var(--tw-contrast, ) var(--tw-grayscale, ) var(--tw-hue-rotate, ) var(--tw-invert, ) var(--tw-saturate, ) var(--tw-sepia, ) var(--tw-drop-shadow, ) !important;
  }
  :is(.motion-reduce\:\[transition-property\:opacity\]\!):where(.s-vidrio, .s-vidrio *) {
    transition-property: opacity !important;
  }
  :is(.motion-reduce\:transition-none):where(.s-vidrio, .s-vidrio *) {
    transition-property: none;
  }
  :is(.motion-reduce\:\[transition-delay\:0s\]\!):where(.s-vidrio, .s-vidrio *) {
    transition-delay: 0s !important;
  }
  :is(:is(:where(.group\/panel)[data-closed] .motion-reduce\:group-data-\[closed\]\/panel\:translate-y-0)):where(.s-vidrio, .s-vidrio *) {
    --tw-translate-y: 0px;
    translate: var(--tw-translate-x) var(--tw-translate-y);
  }
  :is(:is(:where(.group\/item)[data-open] .motion-reduce\:group-data-\[open\]\/item\:scale-100)):where(.s-vidrio, .s-vidrio *) {
    --tw-scale-x: 100%;
    --tw-scale-y: 100%;
    --tw-scale-z: 100%;
    scale: var(--tw-scale-x) var(--tw-scale-y);
  }
  :is(:is(:where(.group\/panel)[data-starting-style] .motion-reduce\:group-data-\[starting-style\]\/panel\:translate-y-0)):where(.s-vidrio, .s-vidrio *) {
    --tw-translate-y: 0px;
    translate: var(--tw-translate-x) var(--tw-translate-y);
  }
  :is(.motion-reduce\:active\:scale-100:active):where(.s-vidrio, .s-vidrio *) {
    --tw-scale-x: 100%;
    --tw-scale-y: 100%;
    --tw-scale-z: 100%;
    scale: var(--tw-scale-x) var(--tw-scale-y);
  }
}
@media (width >= 40rem) {
  :is(.sm\:w-64):where(.s-vidrio, .s-vidrio *) {
    width: calc(var(--spacing) * 64);
  }
  :is(.sm\:flex-none):where(.s-vidrio, .s-vidrio *) {
    flex: none;
  }
  :is(.sm\:text-sm):where(.s-vidrio, .s-vidrio *) {
    font-size: var(--text-sm);
    line-height: var(--tw-leading, var(--text-sm--line-height));
  }
  :is(.sm\:text-\[13px\]):where(.s-vidrio, .s-vidrio *) {
    font-size: 13px;
  }
  :is(.sm\:\[--glass-open\:1\]):where(.s-vidrio, .s-vidrio *) {
    --glass-open: 1;
  }
}
@media (width >= 48rem) {
  :is(.md\:w-72):where(.s-vidrio, .s-vidrio *) {
    width: calc(var(--spacing) * 72);
  }
}
@media (width >= 64rem) {
  :is(.lg\:hidden):where(.s-vidrio, .s-vidrio *) {
    display: none;
  }
}
:is(.rtl\:origin-right:where(:dir(rtl), [dir="rtl"], [dir="rtl"] *)):where(.s-vidrio, .s-vidrio *) {
  transform-origin: 100%;
}
:is(.rtl\:-scale-x-100:where(:dir(rtl), [dir="rtl"], [dir="rtl"] *)):where(.s-vidrio, .s-vidrio *) {
  --tw-scale-x: calc(100% * -1);
  scale: var(--tw-scale-x) var(--tw-scale-y);
}
:is(.dark\:border-white\/8:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  border-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    border-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
:is(.dark\:border-white\/15:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  border-color: color-mix(in srgb, var(--s-fg) 15%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    border-color: color-mix(in oklab, var(--s-fg) 15%, transparent);
  }
}
:is(.dark\:border-white\/45:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  border-color: color-mix(in srgb, var(--s-fg) 45%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    border-color: color-mix(in oklab, var(--s-fg) 45%, transparent);
  }
}
:is(.dark\:bg-\[\#282828\]\/\(--glass-card-tint-dark\):where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-card-tint-dark), transparent);
  }
}
:is(.dark\:bg-\[\#FF5C6C29\]:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-error-bg);
}
:is(.dark\:bg-black\/\(--glass-accordion-tint\):where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-accordion-tint), transparent);
  }
}
:is(.dark\:bg-black\/\(--glass-toast-tint\):where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-surface);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) var(--glass-toast-tint), transparent);
  }
}
:is(.dark\:bg-neutral-700:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: var(--s-lens);
}
:is(.dark\:bg-neutral-900\/70:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-surface) 70%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-surface) 70%, transparent);
  }
}
:is(.dark\:bg-white\/10:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-fg) 10%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-fg) 10%, transparent);
  }
}
:is(.dark\:bg-white\/\[0\.08\]:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
:is(.dark\:text-\[\#FFA3AC\]:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-error-fg);
}
:is(.dark\:text-neutral-400:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-3);
}
:is(.dark\:text-white:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg);
}
:is(.dark\:ring-white\/8:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  --tw-ring-color: color-mix(in srgb, var(--s-fg) 8%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    --tw-ring-color: color-mix(in oklab, var(--s-fg) 8%, transparent);
  }
}
@media (hover: hover) {
  :is(.dark\:hover\:text-white:where(.dark, .dark *):hover):where(.s-vidrio, .s-vidrio *) {
    color: var(--s-fg);
  }
}
:is(.dark\:data-\[highlighted\]\:bg-white\/12:where(.dark, .dark *)[data-highlighted]):where(.s-vidrio, .s-vidrio *) {
  background-color: color-mix(in srgb, var(--s-fg) 12%, transparent);
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--s-fg) 12%, transparent);
  }
}
:is(.data-\[glass-tone\=dark\]\:\[\&_\[data-destructive\]\]\:text-red-400[data-glass-tone="dark"] [data-destructive]):where(.s-vidrio, .s-vidrio *) {
  color: var(--color-red-400);
}
:is(.\[\&_\[data-glass-host\]\]\:gap-2\! [data-glass-host]):where(.s-vidrio, .s-vidrio *) {
  gap: calc(var(--spacing) * 2) !important;
}
:is(.\[\&_\[data-glass-host\]\]\:text-sm\! [data-glass-host]):where(.s-vidrio, .s-vidrio *) {
  font-size: var(--text-sm) !important;
  line-height: var(--tw-leading, var(--text-sm--line-height)) !important;
}
:is(.\[\&_\[data-glass-host\]\]\:font-semibold\! [data-glass-host]):where(.s-vidrio, .s-vidrio *) {
  --tw-font-weight: var(--font-weight-semibold) !important;
  font-weight: var(--font-weight-semibold) !important;
}
:is(.\[\&_svg\]\:size-3\.5 svg):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 3.5);
  height: calc(var(--spacing) * 3.5);
}
:is(.\[\&_svg\]\:size-4 svg):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 4);
  height: calc(var(--spacing) * 4);
}
:is(.\[\&_svg\]\:size-5 svg):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 5);
  height: calc(var(--spacing) * 5);
}
:is(.\[\&_svg\]\:size-5\! svg):where(.s-vidrio, .s-vidrio *) {
  width: calc(var(--spacing) * 5) !important;
  height: calc(var(--spacing) * 5) !important;
}
:is(.\[\&_svg\]\:size-\[18px\] svg):where(.s-vidrio, .s-vidrio *) {
  width: 18px;
  height: 18px;
}
:is(.\[\&_svg\]\:shrink-0 svg):where(.s-vidrio, .s-vidrio *) {
  flex-shrink: 0;
}
@media (hover:none) {
  :is(.\[\@media\(hover\:none\)\]\:opacity-100):where(.s-vidrio, .s-vidrio *) {
    opacity: 100%;
  }
}
@media (pointer:coarse) {
  :is(.\[\@media\(pointer\:coarse\)\]\:min-h-12):where(.s-vidrio, .s-vidrio *) {
    min-height: calc(var(--spacing) * 12);
  }
  :is(.\[\@media\(pointer\:coarse\)\]\:\[\&_\[role\=tab\]\]\:min-h-11 [role=tab]):where(.s-vidrio, .s-vidrio *) {
    min-height: calc(var(--spacing) * 11);
  }
}
:is([data-closed] + .\[\[data-closed\]\+\&\]\:data-\[closed\]\:-mt-px[data-closed]):where(.s-vidrio, .s-vidrio *) {
  margin-top: -1px;
}
:is([data-glass-host]:not([data-glass-ready]) .\[\[data-glass-host\]\:not\(\[data-glass-ready\]\)_\&\]\:opacity-0):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is([data-glass-moving] .\[\[data-glass-moving\]_\&\]\:opacity-0):where(.s-vidrio, .s-vidrio *) {
  opacity: 0%;
}
:is([data-glass-moving] .\[\[data-glass-moving\]_\&\]\:transition-none):where(.s-vidrio, .s-vidrio *) {
  transition-property: none;
}
:is([data-glass-traveling] .\[\[data-glass-traveling\]_\&\]\:text-neutral-500):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-3);
}
:is([data-glass-traveling] .dark\:\[\[data-glass-traveling\]_\&\]\:text-neutral-400:where(.dark, .dark *)):where(.s-vidrio, .s-vidrio *) {
  color: var(--s-fg-3);
}
:is([data-open] + .\[\[data-open\]\+\&\]\:rounded-t-\[18px\]):where(.s-vidrio, .s-vidrio *) {
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
}
@property --tw-translate-x {
  syntax: "*";
  inherits: false;
  initial-value: 0;
}
@property --tw-translate-y {
  syntax: "*";
  inherits: false;
  initial-value: 0;
}
@property --tw-translate-z {
  syntax: "*";
  inherits: false;
  initial-value: 0;
}
@property --tw-scale-x {
  syntax: "*";
  inherits: false;
  initial-value: 1;
}
@property --tw-scale-y {
  syntax: "*";
  inherits: false;
  initial-value: 1;
}
@property --tw-scale-z {
  syntax: "*";
  inherits: false;
  initial-value: 1;
}
@property --tw-rotate-x {
  syntax: "*";
  inherits: false;
}
@property --tw-rotate-y {
  syntax: "*";
  inherits: false;
}
@property --tw-rotate-z {
  syntax: "*";
  inherits: false;
}
@property --tw-skew-x {
  syntax: "*";
  inherits: false;
}
@property --tw-skew-y {
  syntax: "*";
  inherits: false;
}
@property --tw-space-y-reverse {
  syntax: "*";
  inherits: false;
  initial-value: 0;
}
@property --tw-border-style {
  syntax: "*";
  inherits: false;
  initial-value: solid;
}
@property --tw-leading {
  syntax: "*";
  inherits: false;
}
@property --tw-font-weight {
  syntax: "*";
  inherits: false;
}
@property --tw-tracking {
  syntax: "*";
  inherits: false;
}
@property --tw-shadow {
  syntax: "*";
  inherits: false;
  initial-value: 0 0 #0000;
}
@property --tw-shadow-color {
  syntax: "*";
  inherits: false;
}
@property --tw-shadow-alpha {
  syntax: "<percentage>";
  inherits: false;
  initial-value: 100%;
}
@property --tw-inset-shadow {
  syntax: "*";
  inherits: false;
  initial-value: 0 0 #0000;
}
@property --tw-inset-shadow-color {
  syntax: "*";
  inherits: false;
}
@property --tw-inset-shadow-alpha {
  syntax: "<percentage>";
  inherits: false;
  initial-value: 100%;
}
@property --tw-ring-color {
  syntax: "*";
  inherits: false;
}
@property --tw-ring-shadow {
  syntax: "*";
  inherits: false;
  initial-value: 0 0 #0000;
}
@property --tw-inset-ring-color {
  syntax: "*";
  inherits: false;
}
@property --tw-inset-ring-shadow {
  syntax: "*";
  inherits: false;
  initial-value: 0 0 #0000;
}
@property --tw-ring-inset {
  syntax: "*";
  inherits: false;
}
@property --tw-ring-offset-width {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}
@property --tw-ring-offset-color {
  syntax: "*";
  inherits: false;
  initial-value: #fff;
}
@property --tw-ring-offset-shadow {
  syntax: "*";
  inherits: false;
  initial-value: 0 0 #0000;
}
@property --tw-outline-style {
  syntax: "*";
  inherits: false;
  initial-value: solid;
}
@property --tw-blur {
  syntax: "*";
  inherits: false;
}
@property --tw-brightness {
  syntax: "*";
  inherits: false;
}
@property --tw-contrast {
  syntax: "*";
  inherits: false;
}
@property --tw-grayscale {
  syntax: "*";
  inherits: false;
}
@property --tw-hue-rotate {
  syntax: "*";
  inherits: false;
}
@property --tw-invert {
  syntax: "*";
  inherits: false;
}
@property --tw-opacity {
  syntax: "*";
  inherits: false;
}
@property --tw-saturate {
  syntax: "*";
  inherits: false;
}
@property --tw-sepia {
  syntax: "*";
  inherits: false;
}
@property --tw-drop-shadow {
  syntax: "*";
  inherits: false;
}
@property --tw-drop-shadow-color {
  syntax: "*";
  inherits: false;
}
@property --tw-drop-shadow-alpha {
  syntax: "<percentage>";
  inherits: false;
  initial-value: 100%;
}
@property --tw-drop-shadow-size {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-blur {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-brightness {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-contrast {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-grayscale {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-hue-rotate {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-invert {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-opacity {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-saturate {
  syntax: "*";
  inherits: false;
}
@property --tw-backdrop-sepia {
  syntax: "*";
  inherits: false;
}
@property --tw-duration {
  syntax: "*";
  inherits: false;
}
@property --tw-ease {
  syntax: "*";
  inherits: false;
}
@property --tw-content {
  syntax: "*";
  initial-value: "";
  inherits: false;
}
@layer properties {
  @supports ((-webkit-hyphens: none) and (not (margin-trim: block))) or ((-moz-orient: inline) and (not (color:rgb(from red r g b)))) {
    *, ::before, ::after, ::backdrop {
      --tw-translate-x: 0;
      --tw-translate-y: 0;
      --tw-translate-z: 0;
      --tw-scale-x: 1;
      --tw-scale-y: 1;
      --tw-scale-z: 1;
      --tw-rotate-x: initial;
      --tw-rotate-y: initial;
      --tw-rotate-z: initial;
      --tw-skew-x: initial;
      --tw-skew-y: initial;
      --tw-space-y-reverse: 0;
      --tw-border-style: solid;
      --tw-leading: initial;
      --tw-font-weight: initial;
      --tw-tracking: initial;
      --tw-shadow: 0 0 #0000;
      --tw-shadow-color: initial;
      --tw-shadow-alpha: 100%;
      --tw-inset-shadow: 0 0 #0000;
      --tw-inset-shadow-color: initial;
      --tw-inset-shadow-alpha: 100%;
      --tw-ring-color: initial;
      --tw-ring-shadow: 0 0 #0000;
      --tw-inset-ring-color: initial;
      --tw-inset-ring-shadow: 0 0 #0000;
      --tw-ring-inset: initial;
      --tw-ring-offset-width: 0px;
      --tw-ring-offset-color: #fff;
      --tw-ring-offset-shadow: 0 0 #0000;
      --tw-outline-style: solid;
      --tw-blur: initial;
      --tw-brightness: initial;
      --tw-contrast: initial;
      --tw-grayscale: initial;
      --tw-hue-rotate: initial;
      --tw-invert: initial;
      --tw-opacity: initial;
      --tw-saturate: initial;
      --tw-sepia: initial;
      --tw-drop-shadow: initial;
      --tw-drop-shadow-color: initial;
      --tw-drop-shadow-alpha: 100%;
      --tw-drop-shadow-size: initial;
      --tw-backdrop-blur: initial;
      --tw-backdrop-brightness: initial;
      --tw-backdrop-contrast: initial;
      --tw-backdrop-grayscale: initial;
      --tw-backdrop-hue-rotate: initial;
      --tw-backdrop-invert: initial;
      --tw-backdrop-opacity: initial;
      --tw-backdrop-saturate: initial;
      --tw-backdrop-sepia: initial;
      --tw-duration: initial;
      --tw-ease: initial;
      --tw-content: "";
    }
  }
}
`;
