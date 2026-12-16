
package app.qwenpulse.monitor;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.inputmethod.EditorInfo;
import java.util.Locale;
import java.util.Set;
import java.util.HashSet;
import java.util.Arrays;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.util.Collections;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
  private static final int BLACK=0xFF000000, PANEL=0xFF0D0D0D, TEXT=0xFFFFFFFF, SUB=0xFFAAAAAA, LINE=0xFF262626;
  private static final Pattern KEY=Pattern.compile("[A-Za-z0-9_-]{20,90}");
  private static final Pattern IPV4=Pattern.compile("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}");
  private static final String PALETTE =
    "(function(){var s=document.getElementById('qwen-pulse-android-theme');if(!s){s=document.createElement('style');s.id='qwen-pulse-android-theme';document.head.appendChild(s);}"+
    "s.textContent=':root{--bg:#000;--panel:#090909;--text:#fff;--muted:#cbd0d2;--mint:#fff;--line:#2e3335;--line-soft:#292929;--turq:#e8f7ed}"+
    "html,body{background:#000!important;color:#fff!important}"+
    ".output{background:rgba(8,8,8,.84)!important}.inspect{background:rgba(9,9,9,.89)!important}"+
    ".status,.fs{background:#0b0b0b!important}.metric strong,.val,.val span:not(.minor),.readouts>span,.axes span{color:#fff!important}"+
    ".note,.subtitle,.scope,footer,.trace .empty{color:#cbd0d2!important}"+
    ".track{background:#272a2c!important}.track i{background:#d1d7da!important}';return true;})()";

  private android.content.SharedPreferences prefs;
  private PairingStore pairing;
  private PhoneAlerts phoneAlerts;
  private FrameLayout root, stage;
  private LinearLayout body;
  private WebView web;
  private View full;
  private WebChromeClient.CustomViewCallback fullCallback;
  private TextView state;
  private Uri address; private boolean loadError, foreground, immersive;
  private boolean keepAwake, protectAmoled;
  private int retryAttempt;
  private long lastInteraction, nextDiscovery, loadStarted;
  private boolean discovering;
  private final Runnable checkConnection=new Runnable(){public void run(){
    WebView active=web;if(!foreground||active==null)return;
    if(loadError||(state.getVisibility()==View.VISIBLE&&SystemClock.elapsedRealtime()-loadStarted>=3000L))discoverPc();
    else active.evaluateJavascript("document.getElementById('connection')?.dataset.state",value->{
      if(active==web&&"\"offline\"".equals(value))discoverPc();
    });
    ui.postDelayed(this,4000L);
  }};
  private final Handler ui = new Handler(Looper.getMainLooper());
  private View nativeBar, nativeDivider;
  private final Runnable retry = () -> { if(foreground && web!=null && loadError) loadMonitor(false); };
  private final Runnable panelShift = new Runnable(){
    public void run(){
      if(!foreground||web==null)return;
      long idle=SystemClock.uptimeMillis()-lastInteraction;
      if(protectAmoled){
        final int[][] steps={{0,0},{2,0},{0,2},{-2,0},{0,-2},{1,-1},{-1,1}};
        int[] pos=steps[(int)((idle/45000L)%steps.length)];
        web.setTranslationX(dpSigned(pos[0]));
        web.setTranslationY(dpSigned(pos[1]));
        if(!loadError&&state.getVisibility()==View.GONE)web.setAlpha(keepAwake&&idle>=300000L?.44f:1f);
      }else resetPixelShift();
      ui.postDelayed(this,15000L);
    }
  };
  private static final Set<String> READ_ROUTES=new HashSet<>(Arrays.asList(
    "/", "/stats", "/api/history", "/api/models", "/api/logs", "/api/sources", "/api/benchmark"));
  private static final Set<String> WRITE_ROUTES=new HashSet<>(Arrays.asList(
    "/api/models", "/api/sources", "/api/benchmark"));

  @Override public void onCreate(Bundle saved){
    super.onCreate(saved);
    getWindow().setStatusBarColor(BLACK); getWindow().setNavigationBarColor(BLACK);
    getWindow().getDecorView().setSystemUiVisibility(0);
    prefs=getSharedPreferences("qwen_monitor_settings",MODE_PRIVATE);
    pairing=new PairingStore(prefs);
    phoneAlerts=new PhoneAlerts(this,ui);
    keepAwake=prefs.getBoolean("native_keep_awake",false);
    protectAmoled=prefs.getBoolean("native_protect_amoled",true);
    WebView.setWebContentsDebuggingEnabled(false);
    String savedUrl=pairing.read();Uri v=savedUrl==null?null:normalize(savedUrl);
    if(v==null)showConnect(); else showMonitor(v);
  }
  private int dp(float p){return (int)(p*getResources().getDisplayMetrics().density+.5f);}
  private GradientDrawable box(int color,int border,int rad){
    GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(rad));
    if(border!=0)d.setStroke(dp(1),border);return d;
  }
  private TextView label(String s,int size,int color,boolean serif){
    TextView v=new TextView(this); v.setText(s);v.setTextColor(color);v.setTextSize(size);
    if(serif)v.setTypeface(Typeface.create("serif",Typeface.NORMAL));
    return v;
  }
  private TextView button(String s,boolean primary){
    TextView v=label(s,14,primary?BLACK:TEXT,false);v.setGravity(Gravity.CENTER);
    v.setPadding(dp(11),0,dp(11),0);v.setMinHeight(dp(40));
    v.setBackground(box(primary?TEXT:PANEL,primary?0:LINE,5));v.setClickable(true);v.setFocusable(true);
    return v;
  }
  static Uri normalize(String s){
    String verified=LanPolicy.pairing(s);
    return verified==null?null:Uri.parse(verified);
  }
  private void newRoot(){
    root=new FrameLayout(this);root.setBackgroundColor(BLACK);setContentView(root);
  }
  private void showConnect(){
    phoneAlerts.stop();
    if(full!=null)exitFull();setMonitorImmersive(false);updateAwake(false);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    if(web!=null){disposeWeb();}
    newRoot();
    ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);
    root.addView(scroll,new FrameLayout.LayoutParams(-1,-1));
    LinearLayout wrap=new LinearLayout(this);wrap.setOrientation(LinearLayout.VERTICAL);wrap.setGravity(Gravity.CENTER_VERTICAL);
    wrap.setPadding(dp(24),dp(22),dp(24),dp(22));scroll.addView(wrap,new ScrollView.LayoutParams(-1,-2));
    LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(18),dp(21),dp(18),dp(17));
    card.setBackground(box(PANEL,LINE,9));wrap.addView(card,new LinearLayout.LayoutParams(-1,-2));
    TextView title=label("AI Pulse",33,TEXT,true);card.addView(title);
    TextView help=label("Вставь полную ссылку на монитор из чата, вместе с частью после #. Телефон и ПК должны быть в одной домашней сети.",14,SUB,false);
    help.setLineSpacing(dp(3),1);LinearLayout.LayoutParams h=new LinearLayout.LayoutParams(-1,-2);h.topMargin=dp(8);h.bottomMargin=dp(14);card.addView(help,h);
    EditText field=new EditText(this);field.setSingleLine(true);
    field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
    field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);field.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);field.setTextColor(TEXT);field.setHintTextColor(0xFF999999);field.setHint("http://192.168.x.x:8766/#…");
    field.setTextSize(14);field.setPadding(dp(12),dp(7),dp(12),dp(7));field.setBackground(box(BLACK,LINE,5));field.setContentDescription("Ссылка локального монитора");
    String saved=pairing.read();if(saved!=null)field.setText(saved);
    card.addView(field,new LinearLayout.LayoutParams(-1,dp(50)));
    TextView error=label("",13,0xFFCCCCCC,false);error.setVisibility(View.GONE);card.addView(error);
    LinearLayout actions=new LinearLayout(this);actions.setOrientation(LinearLayout.HORIZONTAL);
    LinearLayout.LayoutParams ap=new LinearLayout.LayoutParams(-1,-2);ap.topMargin=dp(13);card.addView(actions,ap);
    TextView paste=button("Вставить",false),go=button("Подключиться",true);
    actions.addView(paste,new LinearLayout.LayoutParams(0,dp(44),1));
    LinearLayout.LayoutParams gp=new LinearLayout.LayoutParams(0,dp(44),1.44f);gp.leftMargin=dp(8);actions.addView(go,gp);
    paste.setOnClickListener(v->{
      ClipboardManager c=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);ClipData data=c==null?null:c.getPrimaryClip();
      if(data!=null&&data.getItemCount()>0){CharSequence val=data.getItemAt(0).coerceToText(this);if(val!=null)field.setText(val.toString().trim());}
    });
    go.setOnClickListener(v->{
      Uri q=normalize(field.getText().toString());
      if(q==null){error.setText("Нужна полная ссылка на локальный монитор: IP, порт 8766/8767 для HTTP или 8768 для HTTPS и ключ после #.");error.setPadding(0,dp(8),0,0);error.setVisibility(View.VISIBLE);return;}
      if(!pairing.save(q.toString())){
        error.setText("Не удалось сохранить подключение. HTTPS-ключ без защищённого хранилища не сохраняется.");
        error.setPadding(0,dp(8),0,0);error.setVisibility(View.VISIBLE);return;
      }
      InputMethodManager im=(InputMethodManager)getSystemService(INPUT_METHOD_SERVICE);
      if(im!=null)im.hideSoftInputFromWindow(field.getWindowToken(),0);
      showMonitor(q);
    });
    getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
    card.setFocusableInTouchMode(true);card.requestFocus();
  }

  private boolean mainUrl(Uri u){return address!=null&&u!=null&&LanPolicy.request(address.toString(),u.toString(),"GET",true);}
  private boolean resourceUrl(Uri u,String method){
    return address!=null&&u!=null&&LanPolicy.request(address.toString(),u.toString(),method,false);
  }
  private static WebResourceResponse blocked(){
    return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
  }
  private void palette(WebView view){
    view.evaluateJavascript("(function(){return !!document.querySelector('.output') && !document.querySelector('meta[name=ai-pulse-version]');})()",legacy->{
      if(view!=web||loadError)return;
      if("true".equals(legacy))view.evaluateJavascript(PALETTE,null);
      view.setAlpha(1f);state.setVisibility(View.GONE);
    });
  }
  private void showMonitor(Uri url){
    address=url;loadError=false;retryAttempt=0;lastInteraction=SystemClock.uptimeMillis();
    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    updateAwake(true);
    if(web!=null){disposeWeb();}
    newRoot();body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);root.addView(body,new FrameLayout.LayoutParams(-1,-1));
    LinearLayout bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);bar.setPadding(dp(10),0,dp(8),0);
    nativeBar=bar;body.addView(bar,new LinearLayout.LayoutParams(-1,dp(43)));
    TextView name=label("AI Pulse",17,TEXT,true);bar.addView(name,new LinearLayout.LayoutParams(0,-2,1));
    TextView reload=button("Обновить",false), edit=button("Связь",false);
    bar.addView(reload,new LinearLayout.LayoutParams(-2,dp(33)));
    LinearLayout.LayoutParams ep=new LinearLayout.LayoutParams(-2,dp(33));ep.leftMargin=dp(5);bar.addView(edit,ep);
    TextView screen=button("Экран",false);LinearLayout.LayoutParams sp=new LinearLayout.LayoutParams(-2,dp(33));sp.leftMargin=dp(5);bar.addView(screen,sp);screen.setOnClickListener(v->screenPreferences());View divider=new View(this);nativeDivider=divider;divider.setBackgroundColor(LINE);body.addView(divider,new LinearLayout.LayoutParams(-1,dp(1)));
    stage=new FrameLayout(this);body.addView(stage,new LinearLayout.LayoutParams(-1,0,1));
    web=new WebView(this);web.setSaveEnabled(false);web.setBackgroundColor(BLACK);web.setAlpha(0f);
    stage.addView(web,new FrameLayout.LayoutParams(-1,-1));
    state=label("Подключаюсь к монитору…",15,SUB,false);state.setGravity(Gravity.CENTER);
    state.setPadding(dp(22),dp(20),dp(22),dp(20));stage.addView(state,new FrameLayout.LayoutParams(-1,-1));
    WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setGeolocationEnabled(false);s.setMediaPlaybackRequiresUserGesture(true);s.setSafeBrowsingEnabled(true);
    s.setAllowFileAccess(false);s.setAllowContentAccess(false);
    s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setSupportMultipleWindows(false);
    s.setJavaScriptCanOpenWindowsAutomatically(false);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
    CookieManager.getInstance().setAcceptCookie(false);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
    web.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !r.isForMainFrame()||!mainUrl(r.getUrl());}
      @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        Uri u=r.getUrl();
        if(r.isForMainFrame()&&!mainUrl(u))return blocked();
        if(!resourceUrl(u,r.getMethod())&&!("data".equals(u.getScheme())&&!r.isForMainFrame()&&"GET".equals(r.getMethod())))return blocked();
        return null;
      }
      @Override public void onPageFinished(WebView v,String l){
        if(v==web&&!loadError&&mainUrl(Uri.parse(l))){retryAttempt=0;ui.removeCallbacks(retry);palette(v);}
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(!r.isForMainFrame()||v!=web)return;
        int code=e.getErrorCode();
        if(code==ERROR_FAILED_SSL_HANDSHAKE)showError("Не удалось проверить защищённое подключение. Проверь HTTPS-сертификат сервера и ссылку в разделе «Связь».");
        else if(code==ERROR_TIMEOUT)showError("ПК не ответил вовремя. Проверь, что AI Pulse запущен на ПК, а телефон в той же сети.");
        else showError("Монитор на ПК недоступен. Запусти AI Pulse на ПК, подключи телефон к той же сети и проверь IP и порт в разделе «Связь».");
      }
      @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse e){if(!r.isForMainFrame()||v!=web)return;
        int code=e.getStatusCode();
        if(code==401)showError("Монитор отклонил вход. Открой «Связь» и вставь новую полную ссылку с ПК, включая ключ после #.");
        else if(code==403)showError("Сервер отклонил подключение. Проверь, что телефон и ПК в одной домашней сети, и скопируй актуальную ссылку с ПК.");
        else if(code>=400)showError("По этому адресу монитор не открылся (HTTP "+code+"). Проверь ссылку в разделе «Связь» и запусти AI Pulse на ПК.");
      }
    });
    web.setWebChromeClient(new WebChromeClient(){
      @Override public void onShowCustomView(View v,CustomViewCallback cb){
        if(full!=null){cb.onCustomViewHidden();return;}
        full=v;fullCallback=cb;root.addView(full,new FrameLayout.LayoutParams(-1,-1));
        root.setSystemUiVisibility(5894);body.setVisibility(View.GONE);
      }
      @Override public void onHideCustomView(){exitFull();}
    });
    reload.setOnClickListener(v->{retryAttempt=0;loadMonitor(true);});
    edit.setOnClickListener(v->showConnect());
    loadMonitor(true);
    ui.removeCallbacks(checkConnection);if(foreground)ui.postDelayed(checkConnection,1000L);
    refreshAlerts();
    ui.removeCallbacks(panelShift);if(foreground)ui.postDelayed(panelShift,15000L);
  }
  private void discoverPc(){
    final Uri previous=address;final WebView active=web;long now=SystemClock.elapsedRealtime();
    if(!foreground||active==null||previous==null||!"http".equals(previous.getScheme())||discovering||now<nextDiscovery)return;
    android.net.ConnectivityManager manager=(android.net.ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
    if(manager==null)return;
    android.net.Network network=null;java.net.Inet4Address local=null;
    java.util.List<android.net.Network> networks=new java.util.ArrayList<>(Arrays.asList(manager.getAllNetworks()));
    android.net.Network primary=manager.getActiveNetwork();
    if(primary!=null&&networks.remove(primary))networks.add(0,primary);
    for(android.net.Network n:networks){
      android.net.NetworkCapabilities caps=manager.getNetworkCapabilities(n);
      android.net.LinkProperties props=manager.getLinkProperties(n);
      if(caps==null||props==null||!caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)||!caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED))continue;
      for(android.net.LinkAddress link:props.getLinkAddresses())if(link.getAddress() instanceof java.net.Inet4Address&&link.getAddress().isSiteLocalAddress()){
        network=n;local=(java.net.Inet4Address)link.getAddress();break;
      }
      if(network!=null)break;
    }
    if(network==null)return;
    final android.net.Network wifi=network;final java.net.Inet4Address ip=local;
    discovering=true;nextDiscovery=now+10000L;
    new Thread(()->{
      String found=LanDiscovery.find(previous.toString(),ip,wifi::bindSocket);
      ui.post(()->{
        discovering=false;
        if(found==null||!foreground||active!=web||!previous.equals(address))return;
        android.net.LinkProperties current=manager.getLinkProperties(wifi);
        if(current==null||current.getLinkAddresses().stream().noneMatch(a->ip.equals(a.getAddress())))return;
        Uri fresh=normalize(found);
        if(fresh!=null&&pairing.save(fresh.toString()))showMonitor(fresh);
      });
    },"ai-pulse-lan-discovery").start();
  }
  private int dpSigned(int p){return p<0?-dp(-p):dp(p);}
  private void resetPixelShift(){if(web!=null){web.setTranslationX(0);web.setTranslationY(0);}}
  private void loadMonitor(boolean explicit){
    if(web==null||address==null)return;loadError=false;loadStarted=SystemClock.elapsedRealtime();ui.removeCallbacks(retry);
    state.setText(explicit?"Подключение к ПК…":"Восстанавливаю связь…");
    state.setVisibility(View.VISIBLE);web.setAlpha(0f);web.loadUrl(address.toString());
  }
  private void showError(String message){
    if(loadError)return;loadError=true;state.setText(message);
    state.setVisibility(View.VISIBLE);web.setAlpha(0f);ui.removeCallbacks(retry);
    if(foreground)ui.postDelayed(retry,Math.min(30000L,2000L << Math.min(4,retryAttempt++)));
  }
  private void updateAwake(boolean active){
    if(active&&keepAwake)getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  }
  private void setMonitorImmersive(boolean on){
    immersive=on;
    if(nativeBar!=null)nativeBar.setVisibility(on?View.GONE:View.VISIBLE);
    if(nativeDivider!=null)nativeDivider.setVisibility(on?View.GONE:View.VISIBLE);
    View d=getWindow().getDecorView();
    if(Build.VERSION.SDK_INT>=30){
      WindowInsetsController c=getWindow().getInsetsController();
      if(c!=null){if(on){c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);c.hide(WindowInsets.Type.systemBars());}
        else c.show(WindowInsets.Type.systemBars());}
    }else d.setSystemUiVisibility(on?5894:0);
  }
  private void refreshAlerts(){
    if(foreground&&web!=null&&prefs.getBoolean("native_alerts",false))phoneAlerts.start(address);
    else phoneAlerts.stop();
  }
  @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
    super.onRequestPermissionsResult(code,permissions,results);
    if(code==962){
      boolean granted=results.length>0&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED;
      prefs.edit().putBoolean("native_alerts",granted).apply();refreshAlerts();
    }
  }
  private void screenPreferences(){
    final String[] names={"Не выключать экран","Сдвиг и затемнение AMOLED","Уведомления, пока монитор открыт"};
    new AlertDialog.Builder(this).setTitle("Режим монитора")
      .setMultiChoiceItems(names,new boolean[]{keepAwake,protectAmoled,prefs.getBoolean("native_alerts",false)},(dlg,which,checked)->{
        if(which==0){keepAwake=checked;updateAwake(true);}
        else if(which==1){protectAmoled=checked;resetPixelShift();}
        else {
          if(checked&&Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            dlg.dismiss();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},962);
          }else{
            prefs.edit().putBoolean("native_alerts",checked).apply();refreshAlerts();
          }
        }
        prefs.edit().putBoolean("native_keep_awake",keepAwake).putBoolean("native_protect_amoled",protectAmoled).apply();
        lastInteraction=SystemClock.uptimeMillis();if(web!=null&&!loadError)web.setAlpha(1f);
      }).setPositiveButton("На весь экран",(d,w)->setMonitorImmersive(true))
      .setNegativeButton("Готово",null).show();
  }
  private void exitFull(){
    if(full==null)return;root.removeView(full);full=null;root.setSystemUiVisibility(0);body.setVisibility(View.VISIBLE);
    if(fullCallback!=null){WebChromeClient.CustomViewCallback cb=fullCallback;fullCallback=null;cb.onCustomViewHidden();}
  }
  @Override public void onBackPressed(){if(full!=null){exitFull();return;}if(immersive){setMonitorImmersive(false);return;}super.onBackPressed();}
  @Override public void onUserInteraction(){super.onUserInteraction();lastInteraction=SystemClock.uptimeMillis();resetPixelShift();
    if(web!=null&&!loadError&&state!=null&&state.getVisibility()==View.GONE)web.setAlpha(1f);}
  @Override protected void onPause(){foreground=false;ui.removeCallbacks(checkConnection);phoneAlerts.stop();ui.removeCallbacks(retry);ui.removeCallbacks(panelShift);updateAwake(false);if(web!=null){web.onPause();web.pauseTimers();}super.onPause();}
  @Override protected void onResume(){super.onResume();foreground=true;if(web!=null){web.onResume();web.resumeTimers();updateAwake(true);lastInteraction=SystemClock.uptimeMillis();
    ui.removeCallbacks(checkConnection);ui.postDelayed(checkConnection,600L);
    if(loadError){ui.removeCallbacks(retry);ui.postDelayed(retry,500L);}ui.removeCallbacks(panelShift);ui.postDelayed(panelShift,15000L);}refreshAlerts();}
  @Override public void onWindowFocusChanged(boolean hasFocus){super.onWindowFocusChanged(hasFocus);if(hasFocus&&immersive)setMonitorImmersive(true);}
  private void disposeWeb(){ui.removeCallbacks(checkConnection);ui.removeCallbacks(retry);ui.removeCallbacks(panelShift);if(web==null)return;WebView w=web;web=null;w.stopLoading();if(w.getParent() instanceof ViewGroup)((ViewGroup)w.getParent()).removeView(w);w.destroy();} @Override protected void onDestroy(){phoneAlerts.close();disposeWeb();super.onDestroy();}
}

