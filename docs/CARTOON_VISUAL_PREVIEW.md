# Ubuntu visual-only cartoon preview

The workflow is a portable first Linux implementation of the Cartoon Shorts Kit visual direction. It does not depend on Windows paths, optional downloaded texture packs, the missing cow model, voice-over, word timings, music or sound effects.

Run the workflow from GitHub Actions. The default preview is 120 frames (5 seconds) at 24 fps and 480x854. The artifact includes a silent MP4, PNG frames and Blender log.

Scope note: the archive itself documents that the Salted Cows sample is incomplete without additional painted signs/props and downloaded assets. Its kit2 builder also expects a missing kit2/tex/meta.json and image set, and selects GPU rendering. This portable workflow therefore renders a self-contained animated sample based on the kit's broad visual direction, not the incomplete Salted Cows production scene. It uses Eevee Next and does not require CUDA or OptiX.

Next step after visual approval: port the original story scene and its missing production assets into this Linux pipeline.
