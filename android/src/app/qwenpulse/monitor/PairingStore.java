package app.qwenpulse.monitor;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

final class PairingStore {
  private static final String ENCRYPTED="pairing_encrypted_v1", LEGACY="monitor_url";
  private static final String ALIAS="AI_Pulse_pairing_AES_v1", PROVIDER="AndroidKeyStore";
  private static final byte VERSION=1;
  private static final int IV_LENGTH=12;
  private static final byte[] AAD="app.qwenpulse.monitor/pairing/v1".getBytes(StandardCharsets.UTF_8);
  private final SharedPreferences prefs;
  PairingStore(SharedPreferences prefs){this.prefs=prefs;}

  private static SecretKey key(boolean create) throws Exception {
    KeyStore ks=KeyStore.getInstance(PROVIDER);
    ks.load(null);
    java.security.Key existing=ks.getKey(ALIAS,null);
    if(existing instanceof SecretKey)return (SecretKey)existing;
    if(!create)throw new IllegalStateException("No key");
    KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,PROVIDER);
    generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256).setRandomizedEncryptionRequired(true).build());
    return generator.generateKey();
  }
  private static String seal(String paired) throws Exception {
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE,key(true));c.updateAAD(AAD);
    byte[] iv=c.getIV(), ciphertext=c.doFinal(paired.getBytes(StandardCharsets.UTF_8));
    if(iv.length!=IV_LENGTH)throw new IllegalStateException("Invalid IV");
    byte[] packed=new byte[1+iv.length+ciphertext.length];packed[0]=VERSION;
    System.arraycopy(iv,0,packed,1,iv.length);
    System.arraycopy(ciphertext,0,packed,1+iv.length,ciphertext.length);
    return Base64.encodeToString(packed,Base64.NO_WRAP);
  }
  private static String open(String blob) throws Exception {
    if(blob.length()>2048)throw new IllegalArgumentException("Invalid value");
    byte[] p=Base64.decode(blob,Base64.NO_WRAP);
    if(p.length<=1+IV_LENGTH+16||p[0]!=VERSION)throw new IllegalArgumentException("Invalid payload");
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Arrays.copyOfRange(p,1,1+IV_LENGTH)));
    c.updateAAD(AAD);
    return LanPolicy.pairing(new String(c.doFinal(p,1+IV_LENGTH,p.length-1-IV_LENGTH),StandardCharsets.UTF_8));
  }
  String read(){
    String blob=prefs.getString(ENCRYPTED,"");
    if(!blob.isEmpty()){
      try{String p=open(blob);if(p!=null){
        if(prefs.contains(LEGACY))prefs.edit().remove(LEGACY).commit();
        return p;
      }}catch(Exception ignored){}
    }
    String legacy=LanPolicy.pairing(prefs.getString(LEGACY,""));
    if(legacy==null)return null;
    try{if(prefs.edit().putString(ENCRYPTED,seal(legacy)).remove(LEGACY).commit())return legacy;}
    catch(Exception ignored){}
    if(legacy.startsWith("http://"))return legacy;
    // Never retain a privileged token in plaintext, including a stale prerelease value.
    prefs.edit().remove(LEGACY).commit();
    return null;
  }
  boolean save(String value){
    String p=LanPolicy.pairing(value);
    if(p==null)return false;
    try{
      if(prefs.edit().putString(ENCRYPTED,seal(p)).remove(LEGACY).commit())return true;
    }catch(Exception ignored){}
    if(!p.startsWith("http://"))return false;
    return prefs.edit().putString(LEGACY,p).remove(ENCRYPTED).commit();
  }
}