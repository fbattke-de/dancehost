import { useEffect, useState } from 'react';
import type { GeneratorContext } from '../engine/generator';
import type { GeneratorSource } from '../engine/types';
import { buildContext } from '../state/context';
import { useData } from '../state/data';

/** The songs a mix, structure or blend picks from, to count them while `on`. Null until they are loaded. */
export function useSourceContext(source: GeneratorSource | null, on: boolean): GeneratorContext | null {
  const data = useData();
  const [found, setFound] = useState<{ of: string; ctx: GeneratorContext } | null>(null);
  const id = source ? `${source.kind}:${source.id}` : '';
  useEffect(() => {
    if (!on || !source) return;
    let gone = false;
    const nothing = () => undefined;
    void buildContext(data, source, nothing, nothing).then((r) => !gone && setFound({ of: id, ctx: r.ctx }), nothing);
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, id]);
  return on && source && found?.of === id ? found.ctx : null;
}
