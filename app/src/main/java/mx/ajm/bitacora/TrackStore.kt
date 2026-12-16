package mx.ajm.bitacora

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class Pt(val t: Long, val lat: Double, val lon: Double, val acc: Float, val speed: Float)

data class Stop(
    var start: Long, var end: Long, var lat: Double, var lon: Double,
    var address: String = "", var open: Boolean = true, var manual: Boolean = false
) {
    fun minutes(): Long = (end - start) / 60000
    fun toJson(): JSONObject = JSONObject().apply {
        put("start", start); put("end", end); put("lat", lat); put("lon", lon)
        put("address", address); put("open", open); put("minutes", minutes()); put("manual", manual)
    }
    companion object {
        fun from(o: JSONObject) = Stop(
            o.getLong("start"), o.getLong("end"), o.getDouble("lat"), o.getDouble("lon"),
            o.optString("address", ""), o.optBoolean("open", false), o.optBoolean("manual", false)
        )
    }
}

/** Guarda los puntos GPS y las paradas por día en archivos internos, y arma el KML para Google Earth. */
class TrackStore(private val ctx: Context) {
    private val dir = File(ctx.filesDir, "tracks").apply { mkdirs() }

    fun pointsFile(date: String) = File(dir, "$date.csv")
    fun stopsFile(date: String) = File(dir, "$date-stops.json")
    fun kmlFile(date: String) = File(dir, "Recorrido $date.kml")
    fun stateFile() = File(dir, "detector.json")

    @Synchronized
    fun append(date: String, p: Pt) {
        pointsFile(date).appendText("${p.t},${p.lat},${p.lon},${p.acc},${p.speed}\n")
    }

    /**
     * Puntos del día. Se guardan en memoria y, cuando el archivo crece, solo se leen las líneas nuevas:
     * antes cada consulta leía y recorría el archivo completo del día (miles de líneas), varias veces por pantalla.
     */
    fun points(date: String): List<Pt> = synchronized(Cache) {
        val f = pointsFile(date)
        if (!f.exists()) { if (Cache.date == date) Cache.reset(""); return emptyList() }
        val len = f.length()
        if (Cache.date != date || len < Cache.len) Cache.reset(date)
        if (len > Cache.len) {
            java.io.RandomAccessFile(f, "r").use { r ->
                r.seek(Cache.len)
                val buf = ByteArray((len - Cache.len).toInt()); r.readFully(buf)
                val txt = String(buf, Charsets.UTF_8)
                val cut = txt.lastIndexOf('\n') + 1          // una línea a medio escribir se lee la próxima vez
                txt.substring(0, cut).split('\n').forEach { l -> parse(l)?.let { Cache.add(it) } }
                Cache.len += txt.substring(0, cut).toByteArray(Charsets.UTF_8).size
            }
        }
        ArrayList(Cache.pts)   // copia: el servicio puede seguir agregando puntos mientras la pantalla lee
    }

    private fun parse(l: String): Pt? {
        val s = l.split(",")
        return if (s.size < 5) null else try {
            Pt(s[0].toLong(), s[1].toDouble(), s[2].toDouble(), s[3].toFloat(), s[4].toFloat())
        } catch (e: Exception) { null }
    }

    /** Caché compartida (servicio y pantalla viven en el mismo proceso). Lleva la distancia acumulada del día. */
    private object Cache {
        var date = ""; var len = 0L
        val pts = ArrayList<Pt>()
        var km = 0.0; var lastGood: Pt? = null
        fun reset(d: String) { date = d; len = 0L; pts.clear(); km = 0.0; lastGood = null }
        fun add(p: Pt) {
            pts.add(p)
            if (p.acc <= 40f) { lastGood?.let { val m = TrackStore.meters(it.lat, it.lon, p.lat, p.lon); if (m > 8) km += m }; lastGood = p }
        }
    }

    @Synchronized
    fun stops(date: String): MutableList<Stop> {
        val f = stopsFile(date)
        if (!f.exists()) return mutableListOf()
        return try {
            val a = JSONArray(f.readText())
            MutableList(a.length()) { Stop.from(a.getJSONObject(it)) }
        } catch (e: Exception) { mutableListOf() }
    }

    @Synchronized
    fun saveStops(date: String, list: List<Stop>) {
        val a = JSONArray(); list.forEach { a.put(it.toJson()) }
        stopsFile(date).writeText(a.toString())
    }

    @Synchronized
    fun removeStop(date: String, index: Int): Boolean {
        val l = stops(date); if (index !in l.indices) return false
        l.removeAt(index); saveStops(date, l); return true
    }

    fun distanceKm(date: String, from: Long = 0L, to: Long = Long.MAX_VALUE): Double {
        if (from <= 0L && to == Long.MAX_VALUE) { points(date); synchronized(Cache) { if (Cache.date == date) return Cache.km / 1000.0 } }
        val pts = points(date).filter { it.acc <= 40f && it.t in from..to }
        var d = 0.0
        for (i in 1 until pts.size) {
            val m = meters(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon)
            if (m > 8) d += m          // ignora el temblor del GPS estando quieto
        }
        return d / 1000.0
    }

    fun summary(date: String): JSONObject {
        val pts = points(date)
        val km = distanceKm(date)
        return JSONObject().apply {
            put("date", date)
            put("points", pts.size)
            put("km", Math.round(km * 10) / 10.0)
            put("first", pts.firstOrNull()?.t ?: 0)
            put("last", pts.lastOrNull()?.let { JSONObject().put("t", it.t).put("lat", it.lat).put("lon", it.lon) } ?: JSONObject.NULL)
            val a = JSONArray(); stops(date).forEach { a.put(it.toJson()) }
            put("stops", a)
        }
    }

    // ---------- KML (Google Earth) ----------
    fun buildKml(date: String, who: String, plates: String, odoKm: String = ""): String =
        buildKml(listOf(date), "Recorrido $date · $who", plates, odoKm)

    /** Días con recorrido grabado dentro de un mes "yyyy-MM". */
    fun daysOf(month: String): List<String> =
        (dir.listFiles() ?: emptyArray()).map { it.name }
            .filter { it.startsWith(month) && it.endsWith(".csv") && !it.contains("stops") }
            .map { it.removeSuffix(".csv") }.sorted()

    fun buildKml(dates: List<String>, title: String, plates: String, odoKm: String = ""): String {
        val hm = SimpleDateFormat("HH:mm", Locale.US)
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val totalKm = dates.sumOf { distanceKm(it) }
        val totalStops = dates.sumOf { stops(it).size }
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
<name>${esc(title)}</name>
<description>${esc("Bitácora Flotilla · por Asbai Jiménez (AJM) · Vehículo $plates · ${"%.1f".format(Locale.US, totalKm)} km por GPS" + (if (odoKm.isNotBlank()) " · $odoKm km por odómetro" else "") + " · $totalStops paradas")}</description>
<Style id="ruta"><LineStyle><color>ff20b0ff</color><width>5</width></LineStyle></Style>
<Style id="parada"><IconStyle><color>ff4f5aff</color><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/red-circle.png</href></Icon></IconStyle></Style>
<Style id="inicio"><IconStyle><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/grn-circle.png</href></Icon></IconStyle></Style>
<Style id="fin"><IconStyle><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/blu-circle.png</href></Icon></IconStyle></Style>
""")
        dates.forEach { date ->
            val pts = points(date).filter { it.acc <= 50f }
            val st = stops(date)
            val multi = dates.size > 1
            if (multi) sb.append("<Folder><name>${esc("$date · ${"%.1f".format(Locale.US, distanceKm(date))} km · ${st.size} paradas")}</name>\n")
            if (pts.isNotEmpty()) {
                sb.append("<Placemark><name>${esc("Ruta " + date)}</name><styleUrl>#ruta</styleUrl><gx:Track>\n")
                pts.forEach { sb.append("<when>").append(iso.format(Date(it.t))).append("</when>\n") }
                pts.forEach { sb.append("<gx:coord>${it.lon} ${it.lat} 0</gx:coord>\n") }
                sb.append("</gx:Track></Placemark>\n")
                sb.append("<Placemark><name>${esc("Inicio " + hm.format(Date(pts.first().t)))}</name><styleUrl>#inicio</styleUrl><Point><coordinates>${pts.first().lon},${pts.first().lat},0</coordinates></Point></Placemark>\n")
                sb.append("<Placemark><name>${esc("Fin " + hm.format(Date(pts.last().t)))}</name><styleUrl>#fin</styleUrl><Point><coordinates>${pts.last().lon},${pts.last().lat},0</coordinates></Point></Placemark>\n")
            }
            sb.append("<Folder><name>Paradas</name>\n")
            st.forEachIndexed { i, s ->
                val t = (if (s.manual) "Parada manual " else "Parada ") + "${i + 1} · ${hm.format(Date(s.start))}–${hm.format(Date(s.end))} (${s.minutes()} min)"
                sb.append("<Placemark><name>${esc(t)}</name><description>${esc(s.address + "\n" + "%.6f, %.6f".format(Locale.US, s.lat, s.lon))}</description>")
                sb.append("<TimeSpan><begin>${iso.format(Date(s.start))}</begin><end>${iso.format(Date(s.end))}</end></TimeSpan>")
                sb.append("<styleUrl>#parada</styleUrl><Point><coordinates>${s.lon},${s.lat},0</coordinates></Point></Placemark>\n")
            }
            sb.append("</Folder>\n")
            if (multi) sb.append("</Folder>\n")
        }
        sb.append("</Document>\n</kml>\n")
        return sb.toString()
    }

    fun buildCsv(date: String): String {
        val hm = SimpleDateFormat("HH:mm", Locale.US)
        val sb = StringBuilder("parada,tipo,fecha,llegada,salida,minutos,latitud,longitud,direccion\n")
        stops(date).forEachIndexed { i, s ->
            sb.append("${i + 1},${if (s.manual) "manual" else "automatica"},$date,${hm.format(Date(s.start))},${hm.format(Date(s.end))},${s.minutes()},")
            sb.append("%.6f,%.6f,".format(Locale.US, s.lat, s.lon))
            sb.append("\"").append(s.address.replace("\"", "'")).append("\"\n")
        }
        return sb.toString()
    }

    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    companion object {
        fun meters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
            val r = 6371000.0
            val dLat = Math.toRadians(lat2 - lat1); val dLon = Math.toRadians(lon2 - lon1)
            val a = sin(dLat / 2) * sin(dLat / 2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2) * sin(dLon / 2)
            return 2 * r * atan2(sqrt(a), sqrt(1 - a))
        }
    }
}

/**
 * Detector de paradas: si el vehículo permanece dentro de [radius] metros durante
 * [minutes] minutos se abre una parada; al alejarse más de radius + 50 m se cierra.
 */
class StopDetector(private val minutes: Int, radius: Int = 150) {
    private val RADIO = radius.toDouble()
    private val SALIDA = radius + 50.0
    var anchorLat = 0.0; var anchorLon = 0.0; var anchorT = 0L
    var lastInsideT = 0L
    var openIndex = -1          // índice de la parada abierta en la lista del día
    private var hasAnchor = false

    sealed class Event {
        data class Opened(val stop: Stop) : Event()
        data class Closed(val stop: Stop) : Event()
        /** Se volvió a detener junto a la parada anterior poco después: es la misma parada (sin aviso nuevo). */
        data class Merged(val stop: Stop) : Event()
    }
    private val MERGE_MS = 10 * 60_000L

    fun feed(p: Pt, stops: MutableList<Stop>): Event? {
        if (p.acc > 50f) return null
        if (!hasAnchor) { reset(p); return null }
        val d = TrackStore.meters(anchorLat, anchorLon, p.lat, p.lon)
        if (openIndex >= 0) {
            val s = stops.getOrNull(openIndex) ?: run { openIndex = -1; return null }
            if (d > SALIDA) {
                s.end = lastInsideT; s.open = false; openIndex = -1
                reset(p)
                return Event.Closed(s)
            }
            if (d <= RADIO) { lastInsideT = p.t; s.end = p.t }
            return null
        }
        if (d <= RADIO) {
            lastInsideT = p.t
            if (p.t - anchorT >= minutes * 60_000L) {
                // mover el vehículo unos metros (estacionarse mejor, ir por algo a la esquina) no es otra parada
                val prev = stops.lastOrNull()
                if (prev != null && !prev.open && anchorT - prev.end <= MERGE_MS &&
                    TrackStore.meters(prev.lat, prev.lon, anchorLat, anchorLon) <= RADIO * 2) {
                    prev.open = true; prev.end = p.t; openIndex = stops.size - 1
                    anchorLat = prev.lat; anchorLon = prev.lon
                    return Event.Merged(prev)
                }
                val s = Stop(anchorT, p.t, anchorLat, anchorLon)
                stops.add(s); openIndex = stops.size - 1
                return Event.Opened(s)
            }
        } else reset(p)
        return null
    }

    /** Parada agregada a mano: queda abierta hasta que el vehículo se aleje. */
    fun openManual(index: Int, lat: Double, lon: Double, t: Long) {
        anchorLat = lat; anchorLon = lon; anchorT = t; lastInsideT = t; openIndex = index; hasAnchor = true
    }

    private fun reset(p: Pt) { anchorLat = p.lat; anchorLon = p.lon; anchorT = p.t; lastInsideT = p.t; hasAnchor = true }

    fun toJson(): JSONObject = JSONObject().apply {
        put("lat", anchorLat); put("lon", anchorLon); put("t", anchorT); put("in", lastInsideT); put("open", openIndex); put("has", hasAnchor)
    }
    fun restore(o: JSONObject) {
        anchorLat = o.optDouble("lat"); anchorLon = o.optDouble("lon"); anchorT = o.optLong("t")
        lastInsideT = o.optLong("in"); openIndex = o.optInt("open", -1); hasAnchor = o.optBoolean("has", false)
    }

}
