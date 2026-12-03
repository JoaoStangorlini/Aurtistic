// Este programa é um software livre (Licença AGPLv3)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Carrega e executa arquivos .ts/.tsx reais do repositório em Node via transpiler TS,
 * permitindo injetar mocks por identificador de import (ex: 'react', '@/lib/supabase/server').
 */
export function createTsTestLoader(relFiles, moduleMocks = {}) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-behav-'));

  const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    skipLibCheck: true,
  };

  for (const rel of relFiles) {
    const srcPath = path.join(ROOT_DIR, rel);
    const code = fs.readFileSync(srcPath, 'utf8');
    const out = ts.transpileModule(code, { compilerOptions, fileName: srcPath });
    const targetPath = path.join(outDir, rel.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, out.outputText, 'utf8');
  }

  function resolveMock(id) {
    if (Object.prototype.hasOwnProperty.call(moduleMocks, id)) {
      return moduleMocks[id];
    }
    return undefined;
  }

  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    const mocked = resolveMock(request);
    if (mocked !== undefined) return mocked;

    if (request.startsWith('@/')) {
      const mapped = path.join(outDir, 'src', request.slice(2));
      for (const cand of [mapped, `${mapped}.js`, path.join(mapped, 'index.js')]) {
        if (fs.existsSync(cand)) return origLoad.call(this, cand, parent, isMain);
      }
    }

    if ((request.startsWith('./') || request.startsWith('../')) && parent?.filename?.startsWith(outDir)) {
      const base = path.resolve(path.dirname(parent.filename), request);
      for (const cand of [base, `${base}.js`, path.join(base, 'index.js')]) {
        if (fs.existsSync(cand)) return origLoad.call(this, cand, parent, isMain);
      }
    }

    return origLoad.call(this, request, parent, isMain);
  };

  return {
    outDir,
    requireModule(relTsOrJs) {
      const jsRel = relTsOrJs.replace(/\.tsx?$/, '.js');
      return require(path.join(outDir, jsRel));
    },
    cleanup() {
      Module._load = origLoad;
      fs.rmSync(outDir, { recursive: true, force: true });
    },
  };
}

function depsChanged(prev, next) {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * Mini-runtime determinístico de Hooks React para testar hooks reais em Node.js.
 */
export function createReactHooksRuntime() {
  let states = [];
  let hookIdx = 0;
  let pendingEffects = [];
  let cleanups = new Map();
  let currentRenderFn = null;
  let currentProps = undefined;
  let currentResult = undefined;

  const reactMock = {
    useState(initial) {
      const idx = hookIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        const next = typeof updater === 'function' ? updater(states[idx]) : updater;
        if (!Object.is(next, states[idx])) {
          states[idx] = next;
        }
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = hookIdx++;
      if (!(idx in states)) {
        states[idx] = { current: initial };
      }
      return states[idx];
    },
    useCallback(fn, deps) {
      const idx = hookIdx++;
      const prev = states[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        states[idx] = { fn, deps };
      }
      return states[idx].fn;
    },
    useMemo(factory, deps) {
      const idx = hookIdx++;
      const prev = states[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        states[idx] = { val: factory(), deps };
      }
      return states[idx].val;
    },
    useEffect(effect, deps) {
      const idx = hookIdx++;
      const prev = states[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        states[idx] = { deps };
        pendingEffects.push({ idx, effect });
      }
    },
    useLayoutEffect(effect, deps) {
      return reactMock.useEffect(effect, deps);
    },
    useContext(ctx) {
      return ctx?._currentValue;
    },
    createContext(defaultValue) {
      return { _currentValue: defaultValue, Provider: ({ children }) => children };
    },
    memo(comp) {
      return comp;
    },
    forwardRef(comp) {
      return comp;
    },
  };

  function flushEffects() {
    const queue = pendingEffects;
    pendingEffects = [];
    for (const item of queue) {
      const prevCleanup = cleanups.get(item.idx);
      if (typeof prevCleanup === 'function') prevCleanup();
      const res = item.effect();
      if (typeof res === 'function') {
        cleanups.set(item.idx, res);
      } else {
        cleanups.delete(item.idx);
      }
    }
  }

  function render(hookFn, props) {
    currentRenderFn = hookFn;
    currentProps = props;
    hookIdx = 0;
    currentResult = currentRenderFn(currentProps);
    flushEffects();
    return currentResult;
  }

  function rerender(nextProps = currentProps) {
    return render(currentRenderFn, nextProps);
  }

  function unmount() {
    for (const fn of cleanups.values()) {
      if (typeof fn === 'function') fn();
    }
    cleanups.clear();
  }

  return {
    reactMock,
    render,
    rerender,
    flushEffects,
    unmount,
    get result() {
      return currentResult;
    },
  };
}
