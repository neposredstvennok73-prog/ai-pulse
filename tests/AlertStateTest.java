package app.qwenpulse.monitor;

public final class AlertStateTest {
  private static void check(int actual,int expected){
    if(actual!=expected)throw new AssertionError(actual+" != "+expected);
  }
  public static void main(String[] args){
    long now=1000000L;
    AlertState alerts=new AlertState();
    check(alerts.missing(),0);check(alerts.missing(),0);check(alerts.missing(),0);
    check(alerts.sample(0,now,now-3000,93),0);
    check(alerts.sample(5000,now+5000,now-3000,93),AlertState.VRAM);
    check(alerts.sample(11000,now+11000,now+10000,94),AlertState.DONE);
    check(alerts.sample(17000,now+17000,now+10000,94),0);
    check(alerts.sample(23000,now+23000,now+21000,87),AlertState.DONE);
    check(alerts.missing(),0);check(alerts.missing(),0);check(alerts.missing(),AlertState.LOST);
    check(alerts.missing(),0);
    check(alerts.sample(210000,now+210000,now+21000,84),0);
    check(alerts.sample(220000,now+220000,now+21000,95),0);
    check(alerts.sample(225000,now+225000,now+21000,95),AlertState.VRAM);
    check(alerts.missing(),0);check(alerts.missing(),0);check(alerts.missing(),AlertState.LOST);
    check(new AlertState().sample(20000,now,now-100,90),0);
  }
}
