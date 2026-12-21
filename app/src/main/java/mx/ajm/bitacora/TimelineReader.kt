package mx.ajm.bitacora

import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.InputStream
import java.io.InputStreamReader

/**
 * Lee el archivo exportado de la Cronología de Google Maps y lo resume en visitas y traslados.
 * Se lee "en streaming" (el archivo puede pesar decenas de MB) y se descartan las trayectorias punto
 * por punto y las señales crudas. Acepta tres formatos:
 *  - Android (Timeline.json, 2024+): { "semanticSegments": [ {startTime, endTime, visit|activity} ] }
 *  - iPhone: [ {startTime, endTime, visit|activity} ] con lugares "geo:lat,lon"
 *  - Google Takeout (anterior): { "timelineObjects": [ {placeVisit|activitySegment} ] }
 * Salida: [{t:"v"|"a", s, e, lat, lon, sem, name, addr, m}] solo de los últimos [days] días.
 */
object TimelineReader {
    private val SKIP = setOf("timelinePath", "rawSignals", "userLocationProfile", "simplifiedRawPath", "waypointPath",
        "transitPath", "parkingEvent", "childVisits", "otherCandidateLocations", "candidates", "activities", "frequentPlaces")

    fun read(input: InputStream, sinceIso: String): JSONArray {
        val out = JSONArray()
        JsonReader(InputStreamReader(input, Charsets.UTF_8)).use { r ->
            r.isLenient = true
            when (r.peek()) {
                JsonToken.BEGIN_ARRAY -> segments(r, out, sinceIso)
                JsonToken.BEGIN_OBJECT -> {
                    r.beginObject()
                    while (r.hasNext()) {
                        when (r.nextName()) {
                            "semanticSegments", "timelineObjects" -> segments(r, out, sinceIso)
                            else -> r.skipValue()
                        }
                    }
                    r.endObject()
                }
                else -> {}
            }
        }
        return out
    }

    private fun segments(r: JsonReader, out: JSONArray, since: String) {
        r.beginArray()
        while (r.hasNext()) {
            val o = obj(r) ?: continue
            convert(o)?.let { if (it.optString("s") >= since) out.put(it) }
        }
        r.endArray()
    }

    /** Un objeto JSON pequeño, sin las listas largas de puntos. */
    private fun obj(r: JsonReader): JSONObject? {
        if (r.peek() != JsonToken.BEGIN_OBJECT) { r.skipValue(); return null }
        val o = JSONObject()
        r.beginObject()
        while (r.hasNext()) {
            val k = r.nextName()
            if (k in SKIP) { r.skipValue(); continue }
            o.put(k, value(r) ?: JSONObject.NULL)
        }
        r.endObject()
        return o
    }

    private fun value(r: JsonReader): Any? = when (r.peek()) {
        JsonToken.BEGIN_OBJECT -> obj(r)
        JsonToken.BEGIN_ARRAY -> { val a = JSONArray(); r.beginArray(); while (r.hasNext()) a.put(value(r) ?: JSONObject.NULL); r.endArray(); a }
        JsonToken.STRING -> r.nextString()
        JsonToken.NUMBER -> r.nextString().let { it.toLongOrNull() ?: it.toDoubleOrNull() ?: it }
        JsonToken.BOOLEAN -> r.nextBoolean()
        JsonToken.NULL -> { r.nextNull(); null }
        else -> { r.skipValue(); null }
    }

    /** "19.6469°, -99.1180°", "geo:19.6469,-99.1180" o {latitudeE7, longitudeE7} → [lat, lon] */
    private fun ll(v: Any?): DoubleArray? {
        if (v is JSONObject) {
            if (v.has("latitudeE7")) return doubleArrayOf(v.optLong("latitudeE7") / 1e7, v.optLong("longitudeE7") / 1e7)
            if (v.has("latLng")) return ll(v.opt("latLng"))
            return null
        }
        val m = Regex("(-?\\d+(?:\\.\\d+)?)\\D+?(-?\\d+(?:\\.\\d+)?)").find(v?.toString() ?: return null) ?: return null
        return doubleArrayOf(m.groupValues[1].toDouble(), m.groupValues[2].toDouble())
    }

    private fun convert(o: JSONObject): JSONObject? {
        // formato Takeout anterior
        o.optJSONObject("placeVisit")?.let { pv ->
            val loc = pv.optJSONObject("location") ?: return null
            val p = ll(loc) ?: return null
            val d = pv.optJSONObject("duration") ?: return null
            return JSONObject().put("t", "v").put("s", d.optString("startTimestamp")).put("e", d.optString("endTimestamp"))
                .put("lat", p[0]).put("lon", p[1]).put("sem", loc.optString("semanticType", ""))
                .put("name", loc.optString("name", "")).put("addr", loc.optString("address", ""))
        }
        o.optJSONObject("activitySegment")?.let { a ->
            val d = a.optJSONObject("duration") ?: return null
            return JSONObject().put("t", "a").put("s", d.optString("startTimestamp")).put("e", d.optString("endTimestamp"))
                .put("m", a.optDouble("distance", 0.0)).put("mode", a.optString("activityType", ""))
        }
        // formatos nuevos (Android / iPhone)
        val s = o.optString("startTime", ""); val e = o.optString("endTime", "")
        if (s.isEmpty()) return null
        o.optJSONObject("visit")?.let { v ->
            val tc = v.optJSONObject("topCandidate") ?: return null
            val p = ll(tc.opt("placeLocation")) ?: return null
            return JSONObject().put("t", "v").put("s", s).put("e", e).put("lat", p[0]).put("lon", p[1])
                .put("sem", tc.optString("semanticType", "")).put("name", "").put("addr", "")
        }
        o.optJSONObject("activity")?.let { a ->
            val tc = a.optJSONObject("topCandidate")
            return JSONObject().put("t", "a").put("s", s).put("e", e)
                .put("m", a.optString("distanceMeters", "0").toDoubleOrNull() ?: 0.0).put("mode", tc?.optString("type", "") ?: "")
        }
        return null
    }
}
