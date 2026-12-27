import React from 'react';
import { useData } from '../state/data';
import { Loading } from './ui';

/**
 * An editor screen that opens once everything stored on the device is read. Opened by its web
 * address or after a reload it would otherwise start empty, and saving would replace what is stored.
 */
export function whenLoaded(Editor: React.ComponentType) {
  return function LoadedEditor() {
    return useData().loaded ? <Editor /> : <Loading />;
  };
}
