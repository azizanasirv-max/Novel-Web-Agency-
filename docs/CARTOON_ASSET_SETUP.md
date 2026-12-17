# Cartoon Shorts asset bootstrap

This branch includes an automated CC0 asset-fetch stage for the Salted Cows example.

## Downloads
- Poly Haven HDRIs used by the cow and set scripts.
- Poly Haven 1K PBR texture maps used by the example.
- Poly Haven glTF props/environment models.
- Quaternius animated Cow GLB from the CC0 Animals Pack, pinned to a source commit.

Poly Haven assets are CC0. Its public API requires a descriptive User-Agent, which the downloader sends. The Quaternius Animals Pack is listed as CC0-1.0 in the source repository's model license table.

## Run
GitHub Actions → **Cartoon Shorts - Fetch CC0 Assets** → Run workflow.

On success, download the `cartoon-shorts-cc0-assets` artifact. It includes `cartoon-assets-manifest.json` with source URLs, byte sizes and SHA-256 hashes.

## Remaining integration boundary
The original uploaded `Cartoon_Shorts_Kit_free.zip` is not yet in this GitHub repository. This workflow produces the asset artifact; it does not claim to render the real story. The source ZIP must be made available to the runner before the real Salted Cows render can be wired end-to-end.

The kit documentation also says the example needs:
- `stories/01-salted-cows/audio/vo.mp3`
- `stories/01-salted-cows/audio/vo_words.json`
- `stories/01-salted-cows/audio/sfx_cues.json`
- referenced SFX files under `sfx_library/`

The kit contains Windows-specific paths and a Windows-only watchdog; those need a Linux portability patch before the story scripts can run on Ubuntu CPU. The smoke-test workflow remains separate.

## Licensing
- Poly Haven assets: CC0; live API integration asks for a visible Poly Haven credit.
- Quaternius Animals Pack: CC0-1.0. Cow model source is pinned in the downloader.
