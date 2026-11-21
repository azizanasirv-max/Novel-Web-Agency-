def choose_layout(source_width: int, source_height: int, target_width: int, target_height: int, visual_confidence: float = 0.0) -> dict:
    """Conservative composition: preserve the entire source unless a future analyzer proves a safe crop."""
    if min(source_width,source_height,target_width,target_height) <= 0:
        raise ValueError("dimensions must be positive")
    ratio=source_width/source_height
    target=target_width/target_height
    return {"mode":"fit_blurred_background" if abs(ratio-target)>0.08 else "fit",
            "crop_allowed":False,"visual_confidence":max(0.0,min(1.0,visual_confidence)),
            "policy":"preserve_full_source"}
