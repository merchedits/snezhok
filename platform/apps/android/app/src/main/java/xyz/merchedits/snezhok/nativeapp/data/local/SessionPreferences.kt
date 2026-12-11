package xyz.merchedits.snezhok.nativeapp.data.local

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import xyz.merchedits.snezhok.nativeapp.data.model.wire
import xyz.merchedits.snezhok.nativeapp.data.remote.Session
import xyz.merchedits.snezhok.nativeapp.data.remote.SessionStore

private val Context.sessionData by preferencesDataStore("session")
private val encryptedSession = stringPreferencesKey("encrypted_session")

class SessionPreferences(private val context: Context) : SessionStore {
    override suspend fun read(): Session? = withContext(Dispatchers.IO) {
        val saved = context.sessionData.data.first()[encryptedSession] ?: return@withContext null
        try {
            val bytes = Base64.decode(saved, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
            wire.decodeFromString<Session>(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
        } catch (failure: Exception) {
            Log.w("SnezhokSession", "Stored credentials could not be opened")
            write(null)
            null
        }
    }

    override suspend fun write(session: Session?) = withContext(Dispatchers.IO) {
        val encrypted = session?.let {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            Base64.encodeToString(cipher.iv + cipher.doFinal(wire.encodeToString(it).encodeToByteArray()), Base64.NO_WRAP)
        }
        context.sessionData.edit { preferences ->
            if (encrypted == null) preferences.remove(encryptedSession)
            else preferences[encryptedSession] = encrypted
        }
        Unit
    }

    private fun key(): SecretKey {
        val alias = "snezhok.session.v1"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }
}
