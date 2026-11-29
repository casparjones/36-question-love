// Einstellungen der App.
//
// firebaseUrl leer  -> Direktmodus: die Geräte synchronisieren sich über einen
//                      öffentlichen MQTT-Broker (kein Account nötig).
// firebaseUrl gesetzt -> Die Geräte synchronisieren sich über deine Firebase
//                      Realtime Database, z. B.
//                      "https://mein-projekt-default-rtdb.europe-west1.firebasedatabase.app"
//
// Beim Deployment über GitHub Actions wird diese Datei aus der Repository-
// Variable FIREBASE_URL neu erzeugt (siehe README).
window.APP_CONFIG = {
  firebaseUrl: '',
};
