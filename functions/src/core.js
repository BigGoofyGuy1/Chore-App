// Shared Firebase handles for every function module.
const functions = require("firebase-functions/v1");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const db = getFirestore();
const messaging = getMessaging();
const publicHttps = functions.runWith({ invoker: "public" });

// firebase-functions v1 does not serialize an `invoker` option for callable
// triggers. Wrap the callable protocol in a public HTTPS trigger so Firebase
// deploys the required allUsers invoker binding while auth is still verified
// by the callable handler below.
function publicOnCall(handler) {
  const callable = functions.https.onCall(handler);
  return publicHttps.https.onRequest((request, response) => callable(request, response));
}

module.exports = { db, messaging, publicOnCall };
