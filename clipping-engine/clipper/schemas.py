from typing import Literal
from pydantic import BaseModel, Field, HttpUrl, field_validator
import re

class CampaignManifest(BaseModel):
    schema_version: Literal["1.0"] = "1.0"
    campaign_id: str = Field(min_length=2, max_length=80)
    name: str = Field(min_length=2, max_length=160)
    marketplace_url: str | None = None
    niche: str = "general"
    source_rights_confirmed: bool = False
    platforms: list[str] = Field(default_factory=lambda: ["shorts"])
    aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    width: int = Field(default=1080, ge=320, le=3840)
    height: int = Field(default=1920, ge=320, le=3840)
    min_clip_seconds: float = Field(default=20, ge=5, le=600)
    max_clip_seconds: float = Field(default=60, ge=5, le=600)
    output_count: int = Field(default=5, ge=1, le=50)
    language: str | None = None
    required_hashtags: list[str] = Field(default_factory=list)
    forbidden_terms: list[str] = Field(default_factory=list)
    caption_style: Literal["none", "basic"] = "basic"
    caption_theme: Literal["bold_pop", "minimal", "podcast", "gaming", "clean"] = "bold_pop"
    caption_position: Literal["top", "middle", "bottom"] = "bottom"
    speaker_labels: bool = True
    speaker_identification: bool = True
    visual_analysis: bool = True
    composition: Literal["auto", "fit", "active_speaker", "split_vertical", "split_horizontal", "picture_in_picture"] = "auto"
    vision_sample_interval: float = Field(default=1.5, ge=0.25, le=10)
    vision_max_samples: int = Field(default=180, ge=10, le=1000)
    @field_validator("campaign_id")
    @classmethod
    def safe_id(cls, value: str) -> str:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", value):
            raise ValueError("campaign_id may contain only letters, digits, _ and -")
        return value
    @field_validator("max_clip_seconds")
    @classmethod
    def duration_order(cls, value: float, info):
        minimum = info.data.get("min_clip_seconds", 20)
        if value < minimum:
            raise ValueError("max_clip_seconds must be >= min_clip_seconds")
        return value

class CreateJobRequest(BaseModel):
    campaign_id: str
    source_url: HttpUrl | None = None
    source_asset_id: str | None = None
    @field_validator("source_asset_id")
    @classmethod
    def asset_id_shape(cls, value):
        if value is not None and not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", value):
            raise ValueError("invalid source_asset_id")
        return value
