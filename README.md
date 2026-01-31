# 🤖🔥 CRM Random Phones API

API **headless** desplegada en **Vercel** para obtener **un número de WhatsApp aleatorio** desde un pool por **agencia**, diferenciando **ADS** vs **NORMAL**.

Diseñada para ser consumida por **Whapify** (u otros sistemas) mediante **HTTP request**, ya que Whapify no permite ejecutar lógica propia.

---

## 🎯 ¿Para qué existe?

- Whapify **no puede ejecutar código**
- El backend real (`api.asesadmin.com`) devuelve **listas de números**
- Esta API:
  - consulta ese backend
  - decide **qué tipo de número usar** (ADS o NORMAL)
  - elige **1 solo número**
  - lo devuelve en un **JSON simple**

---

## 🧠 Arquitectura

CRM: Whapify/Chatrace/Manychat etc (External Request)
|
v
Vercel API (este repo)
|
v
api.asesadmin.com


---

## 🚀 Endpoint

GET /api/get-random-phone

### Query params

| Param        | Tipo    | Obligatorio | Descripción |
|-------------|---------|-------------|-------------|
| agency_id   | number  | ✅ Sí        | ID de la agencia |
| ads         | boolean | ❌ No        | `true` = ADS, `false` = NORMAL (default) |

---

## 📌 Ejemplos de uso

### Obtener número **ADS**
GET https://crm-random-phones-api.vercel.app/api/get-random-phone?agency_id=17&ads=true

### Obtener número **NORMAL**
GET https://crm-random-phones-api.vercel.app/api/get-random-phone?agency_id=17&ads=false

---

## ✅ Respuesta exitosa (200)

```json
{
  "number": "5493516771716",
  "agency_id": 17,
  "chosen_from": "ads.whatsapp",
  "use_ads": true,
  "ms": 143
}

❌ Errores
400 – Parámetros inválidos
{
  "error": "MISSING_OR_INVALID_AGENCY_ID"
}
503 – Sin números disponibles / upstream caído
{
  "error": "NO_NUMBER_AVAILABLE"
}

