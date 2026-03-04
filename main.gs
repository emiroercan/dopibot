// --- AYARLAR ---
const TELEGRAM_TOKEN = 'TOKEN';
const DOPIGO_TOKEN = 'TOKEN';
const LOG_SHEET_NAME = 'Logs'; // Bu isimde bir sayfa oluşturun

function testBot() {
  // 1. Verify which bot this token belongs to
  const meResp = UrlFetchApp.fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/getMe`);
  logToSheet("getMe: " + meResp.getContentText());

  // 2. Try sending a message with JSON body instead of form-encoded
  const resp = UrlFetchApp.fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ chat_id: 1087630461, text: "test" }),
    muteHttpExceptions: true
  });
  logToSheet("sendMessage test: " + resp.getContentText());
}


function logToSheet(message) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(LOG_SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(LOG_SHEET_NAME);
      sheet.appendRow(['Timestamp', 'Message']);
    }
    sheet.appendRow([new Date().toISOString(), message]);
  } catch (e) {
    // son çare — loglama kendisi patlarsa sessizce geç
  }
}

function doPost(e) {
  logToSheet("=== doPost TRIGGERED ===");
  logToSheet("Raw postData: " + e.postData.contents);

  const contents = JSON.parse(e.postData.contents);
  logToSheet("Parsed contents keys: " + Object.keys(contents));

  if (!contents.message || !contents.message.text) {
    logToSheet("EXIT: No message or no text. message exists: " + !!contents.message);
    return;
  }

  const chatId = contents.message.chat.id;
  const userId = contents.message.from.id;
  const rawText = contents.message.text.trim();
  logToSheet("chatId: " + chatId + " | userId: " + userId + " | rawText: '" + rawText + "'");

  // 1. Yetki Kontrolü
  if (!isUserAuthorized(userId)) {
    logToSheet("EXIT: User not authorized: " + userId);
    sendTelegramMessage(chatId, "⛔ *Yetkisiz Erişim:* Telegram ID'niz sistemde kayıtlı değil. (ID: `" + userId + "`) ");
    return;
  }
  logToSheet("Auth OK for userId: " + userId);

  // Komut temizliği
  const cleanText = rawText.replace(/^\/\w+\s*/, "");
  const parts = cleanText.split(/\s+/);
  const inputSku = parts[0];
  const yeniStok = parts.length > 1 ? parts[1] : null;
  logToSheet("cleanText: '" + cleanText + "' | inputSku: '" + inputSku + "' | yeniStok: " + yeniStok);

  // 2. Tabloda Ürün Ara
  logToSheet("Searching sheet for SKU: '" + inputSku + "'");
  const urunVerisi = getProductDataFromSheet(inputSku);

  if (!urunVerisi) {
    logToSheet("EXIT: SKU not found in sheet: '" + inputSku + "'");
    sendTelegramMessage(chatId, `❌ *Hata:* "${inputSku}" SKU'su ana tabloda bulunamadı.`);
    return;
  }
  logToSheet("Sheet match — name: '" + urunVerisi.name + "' | merchantSku: '" + urunVerisi.merchantSku + "'");

  // 3. Dopigo API İşlemi
  logToSheet("Calling Dopigo — merchantSku: '" + urunVerisi.merchantSku + "' | yeniStok: " + yeniStok);
  const sonuc = callDopigo(urunVerisi.merchantSku, yeniStok);
  logToSheet("Dopigo result: " + JSON.stringify(sonuc));

  if (sonuc.success) {
    let mesaj = yeniStok !== null ? "✅ *STOK GÜNCELLENDİ*" : "ℹ️ *MEVCUT DURUM*";
    const reply = 
      `${mesaj}\n\n` +
      `📦 *Ürün:* ${urunVerisi.name}\n` +
      `🆔 *SKU:* ${inputSku}\n` +
      `🔢 *Stok:* ${sonuc.data.stock}\n` +
      `💰 *Fiyat:* ${sonuc.data.price} TL`;
    logToSheet("Sending success message to Telegram");
    sendTelegramMessage(chatId, reply);
  } else {
    logToSheet("Sending error message to Telegram: " + sonuc.error);
    sendTelegramMessage(chatId, `⚠️ *Dopigo Hatası:* ${sonuc.error}`);
  }
  logToSheet("=== doPost COMPLETE ===");
}

function isUserAuthorized(userId) {
  logToSheet("isUserAuthorized called for: " + userId);
  return true;
}

function getProductDataFromSheet(sku) {
  logToSheet("getProductDataFromSheet called for SKU: '" + sku + "'");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheets()[0];
  const data = sheet.getDataRange().getValues();
  logToSheet("Sheet rows (incl header): " + data.length);

  for (let i = 1; i < data.length; i++) {
    const cellValue = data[i][5].toString().trim();
    if (cellValue === sku) {
      logToSheet("MATCH at row " + (i + 1) + " — F: '" + cellValue + "' | C: '" + data[i][2] + "' | G: '" + data[i][6] + "'");
      return {
        name: data[i][2],
        merchantSku: data[i][6].toString().trim()
      };
    }
  }
  logToSheet("No match. First 5 F-column values: " + data.slice(1, 6).map(r => "'" + r[5] + "'").join(", "));
  return null;
}

function doGet(e) {
  logToSheet("doGet called");
  return ContentService.createTextOutput("Bot Sistemi Aktif! Webhook çalışıyor.");
}

function callDopigo(mSku, stockValue) {
  const url = `https://panel.dopigo.com/api/v1/products/update_product_by_foreign_sku/${mSku}/`;
  const payload = stockValue !== null ? { stock: parseInt(stockValue) } : {};
  logToSheet("callDopigo — URL: " + url);
  logToSheet("callDopigo — method: PUT | payload: " + JSON.stringify(payload));

  const options = {
    method: "put",
    contentType: "application/json",
    headers: { "Authorization": "Token " + DOPIGO_TOKEN },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  try {
    const response = UrlFetchApp.fetch(url, options);
    const code = response.getResponseCode();
    const body = response.getContentText();
    logToSheet("Dopigo response code: " + code);
    logToSheet("Dopigo response body: " + body.substring(0, 500));

    if (code === 200 || code === 204) {
      const json = body ? JSON.parse(body) : {};
      logToSheet("Dopigo parsed JSON: " + JSON.stringify(json));
      return { success: true, data: json };
    }

    const errorJson = body ? JSON.parse(body) : {};
    logToSheet("Dopigo error response: " + JSON.stringify(errorJson));
    return { success: false, error: errorJson.detail || "Hata kodu: " + code };
  } catch (err) {
    logToSheet("Dopigo EXCEPTION: " + err.message + " | stack: " + err.stack);
    return { success: false, error: "Dopigo'ya bağlanılamadı: " + err.message };
  }
}
function sendTelegramMessage(chatId, text) {
  const url = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;
  logToSheet("sendTelegramMessage — chatId: " + chatId + " | text length: " + text.length);
  try {
    const resp = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ chat_id: chatId, text: text, parse_mode: "Markdown" }),
      muteHttpExceptions: true
    });
    logToSheet("Telegram response code: " + resp.getResponseCode());
    logToSheet("Telegram response body: " + resp.getContentText().substring(0, 300));
  } catch (err) {
    logToSheet("Telegram EXCEPTION: " + err.message);
  }
}
