#!/usr/bin/env python3
"""Fetch CC0 assets required by the Salted Cows Blender example."""
from __future__ import annotations
import argparse, hashlib, json, pathlib, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEFAULT_ASSETS = ROOT / "rick-style-short" / "kit" / "rick-match" / "assets"
UA = "NovelWebAgency-CartoonShorts-AssetBootstrap/1.0 (GitHub Actions)"
POLY = "https://api.polyhaven.com"
QUATERNIUS_COW = ("https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/"
    "e47a86cdc6a7c57ea8c8e515602953da2e24c50e/public/glb/animals_pack/Cow.glb")
HDRIS = {
 "kloofendal_48d_partly_cloudy_puresky_4k.hdr": ("kloofendal_48d_partly_cloudy_puresky", "4k"),
 "kloppenheim_07_puresky_4k.hdr": ("kloppenheim_07_puresky", "4k"),
 "qwantani_mid_morning_puresky_2k.hdr": ("qwantani_mid_morning_puresky", "2k"),
}
TEXTURES = ["bamboo_veneer","castle_brick_01","dirt_floor","dry_ground_01","hessian_230","hessian_380",
 "lacquered_cherry_wood","pine_bark","reed_roof_04","rough_linen","rough_wood","rusty_metal_04",
 "stone_01","weathered_plank_siding","weathered_planks","white_plaster_rough_01"]
MODELS = ["barrel_03","boulder_01","dry_branches_medium_01","island_tree_02","rock_07","stone_01","wooden_bucket_01"]
PH_MODELS = ["dead_tree_trunk","street_lamp_01","tree_stump_01","watering_can_metal_01","wooden_barrels_01","wooden_crate_01"]

def request(url):
    req=urllib.request.Request(url,headers={"User-Agent":UA})
    with urllib.request.urlopen(req,timeout=180) as r: return r.read()

def save(url,path):
    path.parent.mkdir(parents=True,exist_ok=True)
    data=path.read_bytes() if path.exists() and path.stat().st_size else request(url)
    if not data: raise RuntimeError("Empty download: "+url)
    path.write_bytes(data)
    return {"path":str(path),"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest(),"source":url}

def api_files(asset_id):
    return json.loads(request(f"{POLY}/files/{asset_id}"))

def download_hdri(assets,filename,asset_id,res):
    node=api_files(asset_id).get("hdri",{}).get(res,{}).get("hdr")
    if not node or not node.get("url"): raise RuntimeError(f"HDRI unavailable: {asset_id}/{res}")
    return save(node["url"],assets/"dl_hdri"/filename)

def download_texture(assets,asset_id):
    files=api_files(asset_id); out=[]
    for channel in ("Diffuse","nor_gl","Rough","Displacement","AO","arm"):
        variants=files.get(channel,{}).get("1k")
        if not variants: continue
        f=variants.get("jpg") or variants.get("png")
        if f and f.get("url"):
            ext=pathlib.Path(f["url"].split("?",1)[0]).suffix or ".jpg"
            out.append(save(f["url"],assets/asset_id/(channel+ext)))
    if not any(pathlib.Path(x["path"]).name.startswith("Diffuse.") for x in out):
        raise RuntimeError(f"No diffuse texture map: {asset_id}")
    return out

def download_model(assets,asset_id,folder):
    node=api_files(asset_id).get("gltf",{}).get("1k",{}).get("gltf")
    if not node or not node.get("url"): raise RuntimeError(f"glTF model unavailable: {asset_id}")
    out=[save(node["url"],folder/pathlib.Path(node["url"].split("?",1)[0]).name)]
    for rel,dep in node.get("include",{}).items():
        if dep.get("url"): out.append(save(dep["url"],folder/rel))
    return out

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--assets-dir",type=pathlib.Path,default=DEFAULT_ASSETS)
    ap.add_argument("--skip-cow",action="store_true")
    ap.add_argument("--skip-models",action="store_true")
    args=ap.parse_args(); assets=args.assets_dir.resolve(); assets.mkdir(parents=True,exist_ok=True)
    manifest={"license":"Poly Haven assets CC0; Quaternius Animals Pack CC0-1.0","assets":[]}
    errors=[]
    for filename,(aid,res) in HDRIS.items():
        try: manifest["assets"].append(download_hdri(assets,filename,aid,res))
        except Exception as e: errors.append(f"HDRI {aid}: {e}")
    for aid in TEXTURES:
        try: manifest["assets"].extend(download_texture(assets,aid))
        except Exception as e: errors.append(f"Texture {aid}: {e}")
    if not args.skip_models:
        for aid in MODELS:
            try: manifest["assets"].extend(download_model(assets,aid,assets/aid))
            except Exception as e: errors.append(f"Model {aid}: {e}")
        for aid in PH_MODELS:
            try: manifest["assets"].extend(download_model(assets,aid,assets/"dl_ph_models"/aid))
            except Exception as e: errors.append(f"Poly Haven prop {aid}: {e}")
    if not args.skip_cow:
        try: manifest["assets"].append(save(QUATERNIUS_COW,assets/"dl_cow"/"quaternius_cow.glb"))
        except Exception as e: errors.append(f"Quaternius cow: {e}")
    manifest["total_bytes"]=sum(x["bytes"] for x in manifest["assets"])
    manifest["errors"]=errors
    (assets/"cartoon-assets-manifest.json").write_text(json.dumps(manifest,indent=2),encoding="utf-8")
    print(json.dumps({"assets_dir":str(assets),"downloaded_files":len(manifest["assets"]),
      "total_mb":round(manifest["total_bytes"]/1_000_000,2),"errors":errors},indent=2))
    if errors: raise SystemExit(1)

if __name__=="__main__": main()
