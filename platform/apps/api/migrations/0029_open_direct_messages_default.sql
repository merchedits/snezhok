-- Allow direct messages from anyone by default so users can message people via search
-- before accepting a friend request. Users can restrict this to 'contacts' or 'nobody'
-- in Privacy settings (/api/v1/users/me/privacy).

ALTER TABLE user_privacy_settings
  ALTER COLUMN direct_messages SET DEFAULT 'everyone';
