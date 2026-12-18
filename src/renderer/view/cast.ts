import type { WebGLRenderer } from 'three';
import { assetUrl } from '../../shared/formats.ts';
import type { Asset } from '../../shared/types.ts';
import { disposeModel, loadModel } from './load.ts';
import { Paint } from './paint.ts';
import { Character } from './retarget.ts';

interface Loaded {
  character: Character;
  paint: Paint;
}

interface Entry {
  /** Changes when the file or its look does, so a stale copy is never reused. */
  key: string;
  ready: Promise<Loaded | null>;
  value?: Loaded | null;
}

/**
 * Your own characters, loaded once and kept between animations, so stepping through a folder of
 * clips doesn't load the same character again for each one.
 */
export class Cast {
  private renderer: WebGLRenderer;
  private entries = new Map<number, Entry>();

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
  }

  /** Null if the model has no body of a person in it. */
  async load(asset: Asset): Promise<Character | null> {
    let entry = this.entries.get(asset.id);
    if (entry && entry.key !== asset.key) {
      this.drop(asset.id);
      entry = undefined;
    }
    if (!entry) {
      const fresh: Entry = { key: asset.key, ready: this.read(asset) };
      fresh.ready.then(
        (value) => (fresh.value = value),
        () => this.entries.get(asset.id) === fresh && this.entries.delete(asset.id),
      );
      this.entries.set(asset.id, (entry = fresh));
    }
    return (await entry.ready)?.character ?? null;
  }

  /** Lets go of every loaded character except the one with this asset id. Ones still loading stay. */
  keep(id: number): void {
    for (const [other, entry] of this.entries) if (other !== id && entry.value !== undefined) this.drop(other);
  }

  private drop(id: number): void {
    const entry = this.entries.get(id);
    this.entries.delete(id);
    entry?.ready.then((loaded) => {
      if (!loaded) return;
      loaded.character.object.removeFromParent();
      loaded.paint.dispose();
      disposeModel(loaded.character.root);
    }, () => {});
  }

  private async read(asset: Asset): Promise<Loaded | null> {
    const model = await loadModel(assetUrl(asset.path), asset.ext, this.renderer);
    const character = Character.from(model.root);
    if (!character) {
      disposeModel(model.root);
      return null;
    }
    // It wears the images chosen for it in its own preview.
    const paint = new Paint(model.root, asset.ext, this.renderer);
    await paint.apply(asset.look);
    return { character, paint };
  }
}
