import { AsciiSpriteCache } from "../index";

export class ScSpriteCache {
  private cache: AsciiSpriteCache;

  constructor(cache: AsciiSpriteCache) {
    this.cache = cache;
  }

  public preRenderAll() {
    // Iso background tile for the space map (drawn by the join page's background pass)
    this.cache.preRender('ISO_SPACE',
`   /\\
  / .\\
  \\  /
   \\/   `, '#101040');

    this.cache.preRender('BASE',
`  ____
 /    \\
 |[==]|
 |____| `, '#AAAAFF');

    this.cache.preRender('MARINE',
` [M]
 /|\\
 / \\  `, '#33FF33');

    this.cache.preRender('MUTALISK',
` ~_O>
 <_/   `, '#FF33FF');
  }
}
