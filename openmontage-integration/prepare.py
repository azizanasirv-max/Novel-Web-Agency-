from pathlib import Path
import shutil

root = Path("openmontage")
composer = root / "remotion-composer"
source = Path("openmontage-integration")
destination = composer / "public" / "noire-ad"
destination.mkdir(parents=True, exist_ok=True)

shutil.copy2(source / "noire-product.svg", destination / "noire-product.svg")
shutil.copy2(source / "NoireAd.tsx", composer / "src" / "NoireAd.tsx")

root_file = composer / "src" / "Root.tsx"
contents = root_file.read_text()
import_line = 'import { NoirePerfumeAd } from "./NoireAd";'
if import_line not in contents:
    contents = contents.replace(
        'import { Composition, CalculateMetadataFunction } from "remotion";',
        'import { Composition, CalculateMetadataFunction } from "remotion";\n' + import_line,
        1,
    )

composition = '''      <Composition
        id="NoirePerfumeAd"
        component={NoirePerfumeAd}
        durationInFrames={600}
        fps={30}
        width={720}
        height={1280}
        defaultProps={{}}
      />
'''
closing = '    </>\n  );\n};'
if 'id="NoirePerfumeAd"' not in contents:
    if closing not in contents:
        raise SystemExit("Could not locate the existing Root.tsx JSX closing block; refusing to overwrite it.")
    contents = contents.replace(closing, composition + closing, 1)

root_file.write_text(contents)
print("Installed NOIRÉ composition into the existing Remotion Root without replacing existing compositions.")
