"""Private, text-only Boson copilot for Novel Web Agency guidance rooms."""

from __future__ import annotations

import asyncio
import json
import logging
from collections import deque

from livekit import rtc
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, room_io
from livekit.plugins import boson

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("nexus-boson-copilot")

AGENT_NAME = "nexus-boson-copilot"
COPILOT_TOPIC = "nexus.copilot"

server = AgentServer()


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    try:
        metadata = json.loads(ctx.job.metadata or "{}")
    except (TypeError, json.JSONDecodeError):
        logger.exception("Invalid agent dispatch metadata")
        return

    client_identity = metadata.get("client_identity")
    if not isinstance(client_identity, str) or not client_identity.startswith("client-"):
        logger.error("Missing or invalid client_identity in dispatch metadata")
        return

    # Fail closed: the agent initially subscribes to NO room tracks. It then
    # subscribes only to microphone audio published by this exact client.
    # In particular, administrator tracks are never subscribed or received.
    def subscribe_client_microphone(
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        if participant.identity != client_identity:
            return
        if publication.kind != rtc.TrackKind.KIND_AUDIO:
            return
        if publication.source != rtc.TrackSource.SOURCE_MICROPHONE:
            return
        if not publication.subscribed:
            publication.set_subscribed(True)
            logger.info("Subscribed to client's microphone track %s", publication.sid)

    # Register before connecting so newly published tracks cannot race setup.
    ctx.room.on("track_published", subscribe_client_microphone)
    await ctx.connect(auto_subscribe=rtc.AutoSubscribe.SUBSCRIBE_NONE)

    # Also handle the case where the client published its microphone before
    # the agent joined. This scans metadata only; it does not receive media
    # until the exact client microphone publication is explicitly subscribed.
    client = ctx.room.remote_participants.get(client_identity)
    if client is not None:
        for publication in client.track_publications.values():
            subscribe_client_microphone(publication, client)

    # Suggestions are buffered only in memory until an administrator joins.
    # They are never written to D1, files, or a recording.
    pending_suggestions: deque[str] = deque(maxlen=8)

    async def send_to_admins(message: str) -> None:
        admin_identities = [
            participant.identity
            for participant in ctx.room.remote_participants.values()
            if participant.identity.startswith("admin-")
        ]
        if not admin_identities:
            pending_suggestions.append(message)
            logger.info("Queued private copilot text; no administrator is in the room yet")
            return

        try:
            await ctx.room.local_participant.send_text(
                message,
                destination_identities=admin_identities,
                topic=COPILOT_TOPIC,
            )
            logger.info("Delivered private copilot text to %d administrator(s)", len(admin_identities))
        except Exception:
            logger.exception("Private copilot text delivery failed; queuing for retry")
            pending_suggestions.append(message)

    async def flush_pending(admin_identity: str) -> None:
        while pending_suggestions:
            message = pending_suggestions.popleft()
            try:
                await ctx.room.local_participant.send_text(
                    message,
                    destination_identities=[admin_identity],
                    topic=COPILOT_TOPIC,
                )
            except Exception:
                logger.exception("Could not deliver queued copilot suggestion")
                pending_suggestions.appendleft(message)
                break

    @ctx.room.on("participant_connected")
    def on_participant_connected(participant: rtc.RemoteParticipant) -> None:
        if participant.identity.startswith("admin-"):
            logger.info("Administrator joined; flushing %d queued private copilot message(s)", len(pending_suggestions))
            if pending_suggestions:
                asyncio.create_task(flush_pending(participant.identity))

    session = AgentSession(
        llm=boson.realtime.RealtimeModel(
            output_modalities=["text"],
            input_audio_transcription_model="higgs-stt-3.1",
        )
    )

    @session.on("user_input_transcribed")
    def on_user_input_transcribed(event) -> None:
        transcript = (getattr(event, "transcript", "") or "").strip()
        if transcript:
            logger.info("Client speech transcription received (%d characters)", len(transcript))

    @session.on("conversation_item_added")
    def on_conversation_item_added(event) -> None:
        item = event.item
        item_type = getattr(item, "type", None)
        role = getattr(item, "role", None)
        text_content = getattr(item, "text_content", None)
        logger.info("Realtime conversation item: type=%s role=%s text_chars=%d",
                    item_type, role, len(text_content or ""))
        if item_type != "message" or role != "assistant":
            return

        suggestion = (text_content or "").strip()
        if suggestion:
            asyncio.create_task(send_to_admins(suggestion))
        else:
            logger.warning("Boson assistant message had no committed text content")

    @session.on("error")
    def on_session_error(event) -> None:
        logger.error("Boson AgentSession error: %s", getattr(event, "error", event))

    copilot_agent = Agent(
        instructions=(
            "You are a private, silent sales and onboarding copilot for the "
            "Novel Web Agency consultant. You hear ONLY the client's microphone "
            "audio in a live consultation. You are not speaking to the client. "
            "After each client turn, return concise, useful written guidance to "
            "the consultant: (1) what the client appears to need, (2) important "
            "facts or questions still unanswered, and (3) one natural next "
            "question or sentence the consultant could use. Be factual; never "
            "invent business details, prices, promises, or completed actions. "
            "If speech is unclear, say so. Keep each suggestion under 70 words. "
            "Do not greet the client, do not role-play a conversation, and do "
            "not produce audio."
        )
    )

    # RoomIO is linked to the same exact client identity. No room-wide audio
    # or transcription is published; only private admin-directed text streams
    # are sent on nexus.copilot.
    await session.start(
        agent=copilot_agent,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            participant_identity=client_identity,
            audio_output=False,
            text_output=False,
            text_input=False,
            video_input=False,
            close_on_disconnect=True,
        ),
    )

    logger.info("Boson copilot session initialized for client identity %s", client_identity)
    await send_to_admins("Copilot session initialized. Waiting for the client's first spoken turn.")


if __name__ == "__main__":
    from livekit.agents import cli

    cli.run_app(server)
