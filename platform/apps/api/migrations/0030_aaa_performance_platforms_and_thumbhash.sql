-- AAA performance indexes, Windows/desktop & multi-provider push platform support,
-- inline ThumbHash placeholders, and indexed scoped attachment lifecycle fanout.

-- 1. Expand session platforms to include Windows/desktop and iOS clients.
ALTER TABLE device_sessions
  DROP CONSTRAINT IF EXISTS device_sessions_platform_check;
ALTER TABLE device_sessions
  ADD CONSTRAINT device_sessions_platform_check
  CHECK (platform IN ('web', 'android', 'windows', 'desktop', 'ios'));

-- 2. Expand push_devices to support direct FCM, Web Push (VAPID), and RuStore alongside Expo.
ALTER TABLE push_devices
  DROP CONSTRAINT IF EXISTS push_devices_platform_check;
ALTER TABLE push_devices
  ADD CONSTRAINT push_devices_platform_check
  CHECK (platform IN ('android', 'web', 'windows', 'ios'));
ALTER TABLE push_devices
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'expo'
    CHECK (provider IN ('expo', 'fcm', 'webpush', 'rustore'));
ALTER TABLE push_devices
  ADD COLUMN IF NOT EXISTS web_push_subscription jsonb;

-- 3. Add compact inline ThumbHash preview column to attachments (~28-40 chars base64).
ALTER TABLE attachments
  ADD COLUMN IF NOT EXISTS thumb_hash text
    CHECK (thumb_hash IS NULL OR length(thumb_hash) <= 128);

-- 4. Eliminate hot-path sequential scans across realtime delivery, media authorization,
--    read receipts, quotas, retention pruning, pinned messages, and voice rosters.
CREATE INDEX IF NOT EXISTS user_events_event_id_idx
  ON user_events(event_id);
CREATE INDEX IF NOT EXISTS message_attachments_attachment_id_idx
  ON message_attachments(attachment_id);
CREATE INDEX IF NOT EXISTS read_states_stream_seq_idx
  ON read_states(stream_kind, stream_id, last_read_sequence);
CREATE INDEX IF NOT EXISTS attachments_owner_id_idx
  ON attachments(owner_id);
CREATE INDEX IF NOT EXISTS attachments_blob_id_idx
  ON attachments(blob_id) WHERE blob_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attachments_thumbnail_id_idx
  ON attachments(thumbnail_attachment_id) WHERE thumbnail_attachment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS media_variants_blob_id_idx
  ON media_variants(blob_id);
CREATE INDEX IF NOT EXISTS events_created_at_idx
  ON events(created_at);
CREATE INDEX IF NOT EXISTS messages_stream_pinned_idx
  ON messages(stream_kind, stream_id, pinned_at DESC)
  WHERE pinned_at IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS cooperative_activity_attachments_attachment_idx
  ON cooperative_activity_attachments(attachment_id);
CREATE INDEX IF NOT EXISTS call_participant_presence_active_idx
  ON call_participant_presence(call_session_id, user_id)
  WHERE left_at IS NULL;

-- Drop unused full-text GIN index (search uses pg_trgm indexes from 0028) and
-- redundant upload capability index (0011 + 0014 both indexed capability_hash).
DROP INDEX IF EXISTS messages_search_idx;
DROP INDEX IF EXISTS upload_capability_active_idx;

-- 5. Include optional thumbHash inside canonical attachment transport payloads.
CREATE OR REPLACE FUNCTION attachment_transport_payload(requested_attachment_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object(
    'id',a.id,
    'ownerId',a.owner_id,
    'kind',a.kind,
    'filename',a.filename,
    'mimeType',coalesce(p.mime_type,a.mime_type),
    'bytes',coalesce(p.bytes,a.bytes),
    'width',coalesce(p.width,a.width),
    'height',coalesce(p.height,a.height),
    'durationMs',coalesce(p.duration_ms,a.duration_ms),
    'quality',a.quality,
    'status',a.status,
    'updatedAt',(extract(epoch from a.updated_at)*1000)::bigint::float8,
    'checksum',b.checksum_sha256,
    'waveform',p.waveform,
    'originalUrl','/api/v1/files/'||a.id,
    'url',CASE WHEN p.id IS NULL THEN '/api/v1/files/'||a.id ELSE '/api/v1/files/'||a.id||'?variant='||p.id END,
    'thumbnailUrl',CASE WHEN t.id IS NOT NULL THEN '/api/v1/files/'||a.id||'?variant='||t.id WHEN a.thumbnail_attachment_id IS NOT NULL THEN '/api/v1/files/'||a.thumbnail_attachment_id ELSE NULL END
  )
  || CASE WHEN p.checksum_sha256 IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('primaryChecksum',p.checksum_sha256) END
  || CASE WHEN a.thumb_hash IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('thumbHash',a.thumb_hash) END
  END
  FROM attachments a
  LEFT JOIN blobs b ON b.id=a.blob_id
  LEFT JOIN LATERAL (SELECT * FROM media_variants WHERE attachment_id=a.id AND role='primary' ORDER BY created_at DESC LIMIT 1) p ON true
  LEFT JOIN LATERAL (SELECT * FROM media_variants WHERE attachment_id=a.id AND role='thumbnail' ORDER BY created_at DESC LIMIT 1) t ON true
  WHERE a.id=requested_attachment_id
$$;

-- 6. Replace the O(ALL_USERS) table scan in publish_attachment_lifecycle with
--    indexed candidate resolution, preserving identical authorization checks
--    and SECURITY DEFINER privileges.
CREATE OR REPLACE FUNCTION publish_attachment_lifecycle(requested_attachment_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  lifecycle_event_id uuid := gen_random_uuid();
  lifecycle_payload jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id',a.id,
    'status',a.status,
    'updatedAt',(extract(epoch from a.updated_at)*1000)::bigint::float8,
    'attachment',attachment_transport_payload(a.id)
  ) INTO lifecycle_payload
  FROM attachments a WHERE a.id=requested_attachment_id;

  IF lifecycle_payload IS NULL THEN
    RAISE EXCEPTION 'Attachment % does not exist', requested_attachment_id;
  END IF;

  INSERT INTO events(id,name,payload) VALUES (lifecycle_event_id,'attachment:updated',lifecycle_payload);

  INSERT INTO user_events(user_id,event_id,payload)
    SELECT candidate.user_id,lifecycle_event_id,lifecycle_payload
    FROM (
      SELECT a.owner_id AS user_id
      FROM attachments a WHERE a.id=requested_attachment_id

      UNION
      SELECT cm.user_id
      FROM message_attachments ma
      JOIN messages m ON m.id=ma.message_id AND m.deleted_at IS NULL AND m.stream_kind='conversation'
      JOIN conversation_members cm ON cm.conversation_id=m.stream_id
      WHERE ma.attachment_id=requested_attachment_id

      UNION
      SELECT sm.user_id
      FROM message_attachments ma
      JOIN messages m ON m.id=ma.message_id AND m.deleted_at IS NULL AND m.stream_kind='channel'
      JOIN channels ch ON ch.id=m.stream_id
      JOIN server_members sm ON sm.server_id=ch.server_id
      WHERE ma.attachment_id=requested_attachment_id

      UNION
      SELECT cm.user_id
      FROM conversations c
      JOIN conversation_members cm ON cm.conversation_id=c.id
      WHERE c.avatar_attachment_id=requested_attachment_id

      UNION
      SELECT sm.user_id
      FROM servers s
      JOIN server_members sm ON sm.server_id=s.id
      WHERE s.icon_attachment_id=requested_attachment_id

      UNION
      SELECT p.user_id
      FROM cooperative_activity_attachments caa
      JOIN cooperative_activity_entries e ON e.id=caa.entry_id
      JOIN cooperative_activity_participants p ON p.activity_id=e.activity_id
      WHERE caa.attachment_id=requested_attachment_id

      UNION
      SELECT CASE WHEN f.user_low_id=pp.user_id THEN f.user_high_id ELSE f.user_low_id END AS user_id
      FROM user_profile_photos pp
      JOIN attachments src ON src.id=pp.attachment_id
      JOIN friendships f ON f.user_low_id=pp.user_id OR f.user_high_id=pp.user_id
      WHERE pp.attachment_id=requested_attachment_id OR src.thumbnail_attachment_id=requested_attachment_id

      UNION
      SELECT peer.user_id
      FROM user_profile_photos pp
      JOIN attachments src ON src.id=pp.attachment_id
      JOIN conversation_members self_cm ON self_cm.user_id=pp.user_id
      JOIN conversation_members peer ON peer.conversation_id=self_cm.conversation_id
      WHERE pp.attachment_id=requested_attachment_id OR src.thumbnail_attachment_id=requested_attachment_id
    ) candidate
    WHERE attachment_visible_to_user(requested_attachment_id,candidate.user_id)
    ON CONFLICT DO NOTHING;

  PERFORM pg_notify('snezhok_events',lifecycle_event_id::text);
  RETURN lifecycle_event_id;
END
$$;

REVOKE ALL ON FUNCTION publish_attachment_lifecycle(uuid) FROM PUBLIC;
