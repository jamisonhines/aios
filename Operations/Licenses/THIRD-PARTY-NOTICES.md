# Third-party notices

AIOS includes material from the projects below. Each keeps its own licence.

## How AIOS itself is licensed

- **All prose is CC BY-SA 4.0:** every Markdown file, whether adapted from myPKA or written for AIOS. The two scripts adapted from myPKA (`validation-script.sh` and `Operations/scripts/migrate-inline-fields-to-frontmatter.py`) are CC BY-SA 4.0 as well. Full text: `Operations/Licenses/CC-BY-SA-4.0.txt`.
- **All other code is MIT:** scripts, hooks, tests, the aios-dashboard plugin and configuration. Full text: `Operations/Licenses/AIOS-MIT.txt`.
- The licence texts and third-party notices in `Operations/Licenses/` keep their own terms.
- The full `LICENSE` and `PROVENANCE.md` live in the AIOS template repository. Updates never copy them into an AIOS instance, so an instance may not have them; this folder carries the licence texts an instance needs.

## myPKA Scaffold v5.5.2, Paperless Movement, S.L.

Parts of the agent contracts, host shims, SOPs, guidelines, workflows, templates, `ADAPTER-PROMPT.md`, `validation-script.sh` and `Operations/scripts/migrate-inline-fields-to-frontmatter.py` are adapted from the myPKA Scaffold v5.5.2.

> Built on the myPKA™ Scaffold by Paperless Movement® / ICOR®.
> Source: https://github.com/myICOR/myPKA
> Licensed under CC BY-SA 4.0.

- myPKA Scaffold © 2026 Paperless Movement®, S.L. (Madrid, Spain).
- Source: https://github.com/myICOR/myPKA (tag `v5.5.2`).
- Licence: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0), https://creativecommons.org/licenses/by-sa/4.0/. Full text in `Operations/Licenses/CC-BY-SA-4.0.txt`.
- Upstream's `NOTICE.md` is kept unchanged at `Operations/Licenses/NOTICE-myPKA.md`, and its `LICENSE` unchanged at `Operations/Licenses/myPKA-v5.5.2-LICENSE.txt`. (Upstream's NOTICE mentions webfonts and a Cockpit expansion; AIOS ships neither.)
- Changes made: the agents, folders and procedures were renamed (for example Larry to Dispatch, Team Knowledge to Operations, PKM to Wiki), the text was edited, rewritten and extended in daily use, and new agents, guidelines, workflows, scripts and plugins were added. `PROVENANCE.md` describes the history; `CHANGELOG.md` records changes since the template started versioning.
- myPKA™, myICOR™, ICOR® and PAPERLESS MOVEMENT® are trademarks of Paperless Movement, S.L. AIOS is not affiliated with or endorsed by Paperless Movement, S.L.

## Iconize (obsidian-icon-folder) 2.14.7, Florian Woelki

`.obsidian/plugins/obsidian-icon-folder/`. MIT, Copyright (c) 2021 Florian Woelki. Source: https://github.com/FlorianWoelki/obsidian-iconize. Full licence text: the `LICENSE` file in that plugin folder. The AIOS template repository carries the plugin and that file. Updates never install or change this plugin, so an AIOS instance has them only if they were copied in when the instance was set up.

Its `main.js` bundles the libraries below. Their notices follow.

### tslib, Microsoft Corporation (0BSD)

```
Copyright (c) Microsoft Corporation.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### JSZip v3.10.1 (MIT or GPL-3.0; used here under MIT)

Source: https://github.com/Stuk/jszip

```
The MIT License

Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### pako, bundled with JSZip (MIT and Zlib)

Source: https://github.com/nodeca/pako

```
(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

pako's zlib port carries the zlib licence:

```
(C) 1995-2013 Jean-loup Gailly and Mark Adler
(C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin

This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
  claim that you wrote the original software. If you use this software
  in a product, an acknowledgment in the product documentation would be
  appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be
  misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.
```

### twemoji (MIT for code)

Source: https://github.com/jdecked/twemoji. The bundle carries only the parser script; emoji graphics load from a CDN at runtime and are not distributed with AIOS (the graphics are CC BY 4.0).

```
MIT License

Copyright (c) 2022–present Jason Sofonia & Justine De Caires
Copyright (c) 2014–2021 Twitter

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Icon packs (Lucide, Tabler, Font Awesome and others) are downloaded by the user at runtime under their own licences; none ship with AIOS.

## aios-dashboard

`.obsidian/plugins/aios-dashboard/`. Part of AIOS, MIT, Copyright (c) 2026 Jamison Hines. Full text: `Operations/Licenses/AIOS-MIT.txt`.
