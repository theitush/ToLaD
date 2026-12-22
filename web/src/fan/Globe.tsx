// The species card's range globe (ToLaD#267): one orthographic globe, the same for every species, drawn on a 2D
// canvas with d3-geo (globe-draw.ts). Dark ocean, Natural Earth land, the current range green and the present-natural
// range the species has lost grey (PHYLACINE 1.2.1), turned to face the range's centre. Drag spins it (no auto-spin);
// a tap shows it alone, full screen, still turned by a drag (ToLaD#506, Alone.tsx), like the photo. A species split since PHYLACINE draws the range of the species it
// was split from, the same way, its credit saying so (ToLaD#486). A species PHYLACINE has no map of gets the Wikimedia map
// (ToLaD#196), and so does every card when the drawing code or globe.json cannot load (the artifact link, no network).
// With neither, or the map failing, the globe bare, captioned 'Range not known' (ToLaD#492), and so for a species PHYLACINE
// lists with no cells to draw (ToLaD#507: its present-natural map a placeholder). A reptile (ToLaD#601, the amniotes' page)
// draws GARD 1.7's map of where it lives today (or, where GARD has none, another's: RANGE_MAPS, ToLaD#635), green alone: no map of its range without people exists, so nothing is
// grey. Its cells are a file of their own (globe-reptiles.json), only ever asked for on the amniotes' page: a card whose
// species is not a mammal asks for it at once, beside globe.json and the drawing code (ToLaD#605: the three in one round
// trip, not three in a row); a mammal's card only if globe.json has no range for it, so a mammal's card never waits on
// it. A range too small to find at the globe's size is ringed (globe-draw.ts rangeRings, ToLaD#605).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { GlobeData, Reptiles, SpeciesRange } from './globe-data';
import { GLOBE_FILE, REPTILES_FILE } from './globe-files';
import { Alone, useAlone } from './Alone';
import { mammalsLoaded, treeName, type TreeName } from './mammals-data';
import { mammaliaTree, speciesUnder, taxonKey, type Split } from './splits';

// The drawing and the data (globe-draw.ts with d3-geo, ~25 kB; globe.json) load when a card first shows a range.
type Draw = typeof import('./globe-draw');
let draw: Draw | null = null;
let pendingDraw: Promise<Draw> | null = null;

/** A sibling file's JSON, asked for now (a failure is its reader's; none reads it, none is reported). */
function requestJson<T>(name: string): Promise<T> {
  const p = new Promise<Response>((ok) => ok(fetch(new URL(name, document.baseURI)))).then(async (r) => {
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return (await r.json()) as T;
  });
  p.catch(() => {});
  return p;
}

/**
 * The drawing code and globe.json, once (later calls share the first; after a failure the next card tries again): the
 * two asked for together (ToLaD#605), not the data once the code is in.
 */
export function loadGlobeCode(): Promise<Draw> {
  if (draw) return Promise.resolve(draw);
  if (!pendingDraw) {
    const globe = requestJson<GlobeData>(GLOBE_FILE);
    pendingDraw = import('./globe-draw')
      .then(async (m) => {
        await m.loadGlobe(() => globe);
        return (draw = m);
      })
      .catch((e) => {
        pendingDraw = null;
        throw e;
      });
  }
  return pendingDraw;
}

let reptileRequest: Promise<Reptiles> | null = null;

/** globe-reptiles.json (ToLaD#601): asked for once, the request kept for its reader; after a failure the next asks again. */
function reptilesJson(): Promise<Reptiles> {
  if (!reptileRequest) {
    const p = requestJson<Reptiles>(REPTILES_FILE);
    reptileRequest = p;
    p.catch(() => {
      if (reptileRequest === p) reptileRequest = null;
    });
  }
  return reptileRequest;
}

let mammals: Set<string> | false | null = null;

/**
 * Whether the amniotes' tree has `sci` under its Mammalia split (ToLaD#605: the card of anything else asks for the
 * reptiles' file at once). True when that cannot be told (the tree not in, or no Mammalia in it): the card then asks
 * only if globe.json has no range for it, as a mammal's does.
 */
export function isMammal(sci: string): boolean {
  if (!mammalsLoaded()) return true;
  if (mammals === null) {
    // (Mammalia is a few splits below the root: breadth first finds it at once.)
    const todo: Split[] = [mammaliaTree()];
    let t: Split | undefined;
    for (let i = 0; i < todo.length && !t; i++) {
      if (taxonKey(todo[i].taxon ?? '') === 'Mammalia') t = todo[i];
      else for (const k of todo[i].kids) if (typeof k !== 'string') todo.push(k);
    }
    mammals = t ? new Set(speciesUnder(t)) : false;
  }
  return mammals === false || mammals.has(sci);
}

/** No range: nothing drawn on the land, faced the same for every species (ToLaD#492). */
const NO_RANGE: SpeciesRange = {
  cur: 0,
  lost: 0,
  curShape: { type: 'MultiPolygon', coordinates: [] },
  lostShape: { type: 'MultiPolygon', coordinates: [] },
  centre: [20, 10],
};

type Rot = [number, number];

/**
 * The globe canvas for a species PHYLACINE maps (or NO_RANGE, for one nothing maps), facing `start` if given (the card's
 * globe as turned, for the one alone), else the range's centre; `onTurn` told each turn. Drawn at its laid-out size,
 * again when the window's changes (the one alone fills the screen).
 */
function GlobeCanvas({ m, d, r, onTap, start, onTurn }: { m: Draw; d: GlobeData; r: SpeciesRange; onTap: () => void; start?: Rot | null; onTurn?: (rot: Rot) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const rot = useRef<Rot>(start ? [start[0], start[1]] : [r.centre[0], Math.max(-60, Math.min(60, r.centre[1]))]);
  const frame = useRef(0);
  const paint = () => {
    frame.current = 0;
    const c = ref.current;
    if (!c) return;
    const css = c.clientWidth || 120;
    const px = Math.round(css * Math.min(2, window.devicePixelRatio || 1));
    if (c.width !== px) c.width = c.height = px;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    // (Its px per CSS px: the rings round a tiny range are sized on screen, ToLaD#605.)
    m.drawGlobe(ctx, d, r, px, rot.current, px / css);
  };
  const ask = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  };
  useLayoutEffect(paint, [m, d, r]);
  useEffect(() => {
    window.addEventListener('resize', ask);
    return () => {
      window.removeEventListener('resize', ask);
      cancelAnimationFrame(frame.current);
    };
  }, []);
  const drag = useRef<{ x: number; y: number; moved: number; id: number } | null>(null);
  return (
    <canvas
      ref={ref}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY, moved: 0, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const g = drag.current;
        if (!g || g.id !== e.pointerId) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        g.x = e.clientX;
        g.y = e.clientY;
        g.moved += Math.abs(dx) + Math.abs(dy);
        // A drag across the globe turns it a third of the way round.
        const k = 120 / (ref.current?.clientWidth || 120);
        rot.current = [rot.current[0] - dx * k, Math.max(-90, Math.min(90, rot.current[1] + dy * k))];
        onTurn?.(rot.current);
        ask();
      }}
      onPointerUp={(e) => {
        const g = drag.current;
        drag.current = null;
        if (g && g.id === e.pointerId && g.moved < 6) onTap();
      }}
      onPointerCancel={() => (drag.current = null)}
    />
  );
}

/**
 * The species' range in the card: the globe once its code and globe.json are in and PHYLACINE maps the species; a
 * dark disc with a spinner while they load, its credit line held hidden (ToLaD#479: the globe's loaded box, which the
 * Wikimedia map's box matches); `fallback` (the Wikimedia map) when PHYLACINE has no map or they cannot load, given
 * what to show if it fails; with no fallback, that: the bare globe saying the range is not known (ToLaD#492), in the same
 * box, so the card moves nothing from open to loaded and every card has a range box.
 */
export function RangeGlobe({ sci, fallback, tree = treeName }: { sci: string; fallback?: (none: ReactNode) => ReactNode; tree?: TreeName }) {
  const [m, setM] = useState<Draw | null | 'failed'>(draw);
  const [alone, show, close] = useAlone();
  // The reptiles' cells (ToLaD#601), asked for on the amniotes' page when globe.json has no range for the species.
  const [more, setMore] = useState<'in' | 'failed' | null>(null);
  // (The card's globe as turned: the one alone starts there.)
  const turned = useRef<Rot | null>(null);
  // Not a mammal on the amniotes' page (ToLaD#605): the reptiles' file asked for now, beside the drawing code and globe.json.
  useEffect(() => {
    if (tree === 'amniotes' && !draw?.reptilesIn() && !isMammal(sci)) reptilesJson();
  }, [tree, sci]);
  useEffect(() => {
    if (m) return;
    let live = true;
    loadGlobeCode().then(
      (x) => live && setM(x),
      () => live && setM('failed'),
    );
    return () => {
      live = false;
    };
  }, [m]);
  const ok = m && m !== 'failed' ? m : null;
  const d = ok?.globeData() ?? null;
  const r = useRangeOf(sci, ok, d);
  const asking = !!ok && !!d && !r && tree === 'amniotes' && !ok.reptilesIn() && more !== 'failed';
  useEffect(() => {
    if (!asking || !ok) return;
    let live = true;
    ok.loadReptiles(reptilesJson).then(
      () => live && setMore('in'),
      () => live && setMore('failed'),
    );
    return () => {
      live = false;
    };
  }, [asking, ok]);
  // PHYLACINE lists the species but draws no range for it: no current map, and a present-natural map that is a
  // placeholder, not a range (ToLaD#507). Not known, whatever map Wikimedia has (Oryzomys curasoae's is the genus's).
  if (ok && r && !r.cur && !r.lost) return <NoRange m={ok} d={d} />;
  if (m === 'failed' || (ok && !r && !asking)) {
    const none = <NoRange m={ok} d={d} />;
    return <>{fallback ? fallback(none) : none}</>;
  }
  // The credit names the map drawn, and only once one is (ToLaD#615): GARD's for a range of today alone (the reptiles),
  // PHYLACINE's for a range with its present-natural map (the mammals: PHYLACINE maps no other class). Before a range is
  // in (the drawing code, globe.json or the reptiles' file still loading), no source, so no bird or reptile is ever
  // credited to a mammal map: the line says "Range", the same height.
  const map = ok && r?.map ? ok.RANGE_MAPS[r.map] : null;
  const credit = !r ? (
    <span className="cap">Range</span>
  ) : map ? (
    // Its map (RANGE_MAPS: GARD 1.7's, or another where GARD has none, ToLaD#635): where it lives today, nothing drawn lost.
    <a href={map.url} target="_blank" rel="noopener">
      {r.from ? (
        <>
          Range of <i>{r.from}</i> before the split · {map.name}
        </>
      ) : (
        <>Range today · {map.name}</>
      )}
    </a>
  ) : (
    <a href="https://doi.org/10.1002/ecy.2443" target="_blank" rel="noopener">
      {r.from ? (
        <>
          Range of <i>{r.from}</i> before the split · PHYLACINE{'\u00a0'}1.2
        </>
      ) : (
        'Range · PHYLACINE 1.2'
      )}
    </a>
  );
  return (
    <figure className={`globe${ok && r ? '' : ' loading'}`}>
      {ok && d && r ? <GlobeCanvas key={sci} m={ok} d={d} r={r} onTap={show} onTurn={(x) => (turned.current = x)} /> : <div className="disc" />}
      {credit}
      {alone && ok && d && r && (
        <Alone credit={credit} onClose={close}>
          {/* (A tap here is the view's to close it, Alone.tsx: the canvas's own tap does nothing.) */}
          <GlobeCanvas m={ok} d={d} r={r} onTap={() => {}} start={turned.current} />
        </Alone>
      )}
    </figure>
  );
}

/** The bare globe, or (its code or data not loaded) its dark disc, captioned in the credit's line. */
function NoRange({ m, d }: { m: Draw | null; d: GlobeData | null }) {
  return (
    <figure className="globe none">
      {m && d ? <GlobeCanvas m={m} d={d} r={NO_RANGE} onTap={() => {}} /> : <div className="disc" />}
      <span className="cap">Range not known</span>
    </figure>
  );
}

function useRangeOf(sci: string, m: Draw | null, d: GlobeData | null): SpeciesRange | null {
  const memo = useRef<{ sci: string; d: GlobeData; r: SpeciesRange | null } | null>(null);
  if (!m || !d) return null;
  if (memo.current?.sci !== sci || memo.current.d !== d) memo.current = { sci, d, r: m.speciesRange(sci, d) };
  return memo.current.r;
}
