'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { MEMBRETE_MEDIQUIR } from '@/app/constants/empresa';
import { useZoomHoja } from '@/app/components/ui/useZoomHoja';

const ENVIA_DEFECTO = 'Mediquir C.A. · RIF: J-30487649-1';

// Etiqueta de envío en formato MEDIA CARTA horizontal (8 in x 5.5 in) sobre CARTA vertical (igual que FacturaFormaLibre).
// Solo imprime la mitad superior de la hoja carta vertical.
export default function EtiquetaEnvioPage() {
    const { id } = useParams();
    const router = useRouter();
    const zoom = useZoomHoja(768, 24);
    const [venta, setVenta] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(null);

    const [envia, setEnvia] = useState(ENVIA_DEFECTO);
    const [recibe, setRecibe] = useState('');
    const [rif, setRif] = useState('');
    const [direccion, setDireccion] = useState('');
    const [telefono, setTelefono] = useState('');
    const [transporte, setTransporte] = useState('');
    const [observacion, setObservacion] = useState('');
    const [bultosInput, setBultosInput] = useState('1');
    const [mostrarEditor, setMostrarEditor] = useState(true);

    const [guardandoBultos, setGuardandoBultos] = useState(false);
    const [mensajeBarra, setMensajeBarra] = useState('');
    const yaImprimioRef = useRef(false);

    const cargarCamposDesdeVenta = (data) => {
        if (!data) return;
        setEnvia(ENVIA_DEFECTO);
        setRecibe(data.cliente?.nombre || 'Cliente al Detal');
        setRif(data.cliente?.identificacion || '');
        setDireccion(data.direccionEntrega || data.cliente?.direccion || '');
        setTelefono(data.cliente?.telefono || '');
        setTransporte(data.quienRetira || '');
        setObservacion('');
        setBultosInput(data.bultosEmpaque ? String(data.bultosEmpaque) : '1');
    };

    useEffect(() => {
        let activo = true;
        fetch(`/api/ventas/${id}`)
            .then(async (res) => {
                const json = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(json.error || 'No se pudo cargar el pedido');
                return json;
            })
            .then((data) => {
                if (!activo) return;
                setVenta(data);
                cargarCamposDesdeVenta(data);
                document.title = `Etiqueta ${data.numeroDocumento || ''}`.trim();
            })
            .catch((e) => { if (activo) setError(e.message); })
            .finally(() => { if (activo) setCargando(false); });
        return () => { activo = false; };
    }, [id]);

    useEffect(() => {
        if (!venta || cargando || yaImprimioRef.current) return undefined;
        const params = new URLSearchParams(window.location.search);
        if (params.get('autoprint') !== '1') return undefined;
        yaImprimioRef.current = true;
        const timer = setTimeout(() => window.print(), 650);
        return () => clearTimeout(timer);
    }, [venta, cargando]);

    const guardarBultos = async ({ silencioso = false } = {}) => {
        const n = parseInt(bultosInput, 10);
        if (!Number.isInteger(n) || n < 1 || n > 9999) {
            if (!silencioso) window.alert('Indica una cantidad válida de bultos (mínimo 1).');
            return false;
        }
        setGuardandoBultos(true);
        setMensajeBarra('');
        try {
            const res = await fetch(`/api/ventas/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'ACTUALIZAR_BULTOS', bultosEmpaque: n }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo actualizar');
            setVenta((v) => (v ? { ...v, bultosEmpaque: n } : v));
            if (!silencioso) setMensajeBarra(`Guardado: ${n} bulto(s)`);
            return true;
        } catch (e) {
            if (!silencioso) window.alert(e.message);
            return false;
        } finally {
            setGuardandoBultos(false);
        }
    };

    const manejarImprimir = async () => {
        const n = parseInt(bultosInput, 10);
        if (venta?.empacadoAt && Number.isInteger(n) && n >= 1 && n <= 9999 && n !== Number(venta.bultosEmpaque)) {
            await guardarBultos({ silencioso: true });
        }
        window.print();
    };

    if (cargando) return <div style={{ padding: '2rem', textAlign: 'center', fontFamily: 'Arial, sans-serif' }}>Cargando etiqueta para imprimir...</div>;
    if (error || !venta) return <div style={{ padding: '2rem', textAlign: 'center', fontFamily: 'Arial, sans-serif' }}>{error || 'Pedido no encontrado.'}</div>;

    const bultosEditado = parseInt(bultosInput, 10);
    const bultosRespaldo = Number.isInteger(Number(venta.bultosEmpaque)) && Number(venta.bultosEmpaque) >= 1 ? Number(venta.bultosEmpaque) : 1;
    const totalBultos = Number.isInteger(bultosEditado) && bultosEditado >= 1 && bultosEditado <= 9999 ? bultosEditado : bultosRespaldo;
    const etiquetas = Array.from({ length: totalBultos }, (_, idx) => idx + 1);
    const fechaTxt = new Date(venta.empacadoAt || venta.fechaEmision || venta.createdAt).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' });

    const enviaMostrar = envia.trim() || ENVIA_DEFECTO;
    const recibeMostrar = recibe.trim() || '—';
    const rifMostrar = rif.trim();
    const direccionMostrar = direccion.trim() || '—';
    const telefonoMostrar = telefono.trim() || '—';
    const transporteMostrar = transporte.trim();
    const obsMostrar = observacion.trim();

    return (
        <div className="et-envoltura">
            <div className="et-barra">
                <span>
                    Etiqueta de envío · {venta.numeroDocumento} · {totalBultos} {totalBultos === 1 ? 'bulto' : 'bultos'} (media carta en hoja carta vertical)
                    {mensajeBarra ? <strong style={{ color: '#5eead4', marginLeft: 8 }}>· {mensajeBarra}</strong> : null}
                </span>
                <span className="et-barra-controles">
                    <button type="button" onClick={() => setMostrarEditor((v) => !v)}>
                        {mostrarEditor ? 'Ocultar editor' : 'Editar datos'}
                    </button>
                    {venta.empacadoAt && (
                        <button type="button" onClick={() => guardarBultos()} disabled={guardandoBultos}>
                            {guardandoBultos ? 'Guardando...' : 'Guardar bultos'}
                        </button>
                    )}
                    <button type="button" className="et-btn-primario" onClick={manejarImprimir} disabled={guardandoBultos}>
                        Imprimir {totalBultos > 1 ? `${totalBultos} etiquetas` : 'etiqueta'}
                    </button>
                    <button type="button" onClick={() => router.push(`/superuser/ventas/${id}`)}>
                        Volver al pedido
                    </button>
                </span>
            </div>

            {mostrarEditor && (
                <div className="et-editor">
                    <div className="et-editor-head">
                        <div>
                            <strong>Personalizar etiqueta antes de imprimir</strong>
                            <span> · Los cambios se ven al instante en todas las etiquetas (no alteran la factura).</span>
                        </div>
                        <button type="button" className="et-editor-reset" onClick={() => cargarCamposDesdeVenta(venta)}>
                            Restablecer datos del pedido
                        </button>
                    </div>
                    <div className="et-editor-grid">
                        <label className="et-field et-span-2">
                            <span>Recibe (Cliente / Destinatario)</span>
                            <input type="text" value={recibe} onChange={(e) => setRecibe(e.target.value)} placeholder="Nombre del destinatario" />
                        </label>
                        <label className="et-field">
                            <span>RIF / C.I.</span>
                            <input type="text" value={rif} onChange={(e) => setRif(e.target.value)} placeholder="Opcional" />
                        </label>
                        <label className="et-field">
                            <span>Teléfono (TLF)</span>
                            <input type="text" value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="Ej: 0414-0000000" />
                        </label>
                        <label className="et-field et-span-2">
                            <span>Transporte / Agencia / Retira</span>
                            <input type="text" value={transporte} onChange={(e) => setTransporte(e.target.value)} placeholder="Ej: Tealca, Zoom, MRW, Retira..." />
                        </label>
                        <label className="et-field">
                            <span>Cantidad de bultos</span>
                            <input
                                type="number"
                                min={1}
                                max={9999}
                                value={bultosInput}
                                onChange={(e) => setBultosInput(e.target.value)}
                            />
                        </label>
                        <label className="et-field">
                            <span>Nota / Observación (opcional)</span>
                            <input type="text" value={observacion} onChange={(e) => setObservacion(e.target.value)} placeholder="Ej: FRÁGIL, COBRO A DESTINO" />
                        </label>
                        <label className="et-field et-span-2">
                            <span>Dirección de entrega</span>
                            <textarea rows={2} value={direccion} onChange={(e) => setDireccion(e.target.value)} placeholder="Dirección completa de entrega o agencia" />
                        </label>
                        <label className="et-field et-span-2">
                            <span>Envía (Remitente)</span>
                            <input type="text" value={envia} onChange={(e) => setEnvia(e.target.value)} />
                        </label>
                    </div>
                </div>
            )}

            <div id="print-section" className="et-lista">
                {etiquetas.map((nroBulto) => (
                    <div
                        key={nroBulto}
                        className="et-hoja-wrap"
                        style={zoom < 1 ? { width: `${8 * zoom}in`, height: `${5.5 * zoom}in`, margin: '0 auto 14px', overflow: 'hidden' } : undefined}
                    >
                        <div
                            className="et-hoja"
                            style={zoom < 1 ? { transform: `scale(${zoom})`, transformOrigin: 'top left', margin: 0 } : undefined}
                        >
                            <div className="et-marco">
                                {/* Membrete Mediquir */}
                                <div className="et-membrete">
                                    <div className="et-membrete-izq">
                                        <img src={MEMBRETE_MEDIQUIR.logoVector || MEMBRETE_MEDIQUIR.logo} alt="Mediquir" className="et-logo" />
                                        <div>
                                            <div className="et-empresa">MEDIQUIR, C.A.</div>
                                            <div className="et-razon">{MEMBRETE_MEDIQUIR.nombre} · RIF: {MEMBRETE_MEDIQUIR.rif}</div>
                                            <div className="et-emp-dir">{MEMBRETE_MEDIQUIR.direccion}</div>
                                            <div className="et-emp-dir">Tlf: {MEMBRETE_MEDIQUIR.telefonos}</div>
                                        </div>
                                    </div>
                                    <div className="et-doc-box">
                                        <div className="et-doc-tit">ETIQUETA DE ENVÍO</div>
                                        <div className="et-doc-num">{venta.numeroDocumento}</div>
                                        <div className="et-doc-fecha">Fecha: {fechaTxt}</div>
                                    </div>
                                </div>

                                {/* Remitente */}
                                <div className="et-envia">
                                    <span className="et-etiqueta">ENVÍA:</span>
                                    <span className="et-envia-val">{enviaMostrar}</span>
                                </div>

                                {/* Destinatario y Cantidad de bultos */}
                                <div className="et-cuerpo">
                                    <div className="et-recibe">
                                        <div className="et-campo">
                                            <div className="et-etiqueta">RECIBE:</div>
                                            <div className="et-recibe-nombre">{recibeMostrar}</div>
                                            {rifMostrar && <div className="et-rif">RIF / C.I.: {rifMostrar}</div>}
                                        </div>

                                        <div className="et-campo">
                                            <div className="et-etiqueta">DIRECCIÓN:</div>
                                            <div className="et-direccion">{direccionMostrar}</div>
                                        </div>

                                        <div className="et-fila-doble">
                                            <div className="et-campo">
                                                <div className="et-etiqueta">TLF:</div>
                                                <div className="et-tlf">{telefonoMostrar}</div>
                                            </div>
                                            {transporteMostrar && (
                                                <div className="et-campo">
                                                    <div className="et-etiqueta">TRANSPORTE / RETIRA:</div>
                                                    <div className="et-transporte">{transporteMostrar}</div>
                                                </div>
                                            )}
                                            {obsMostrar && (
                                                <div className="et-campo">
                                                    <div className="et-etiqueta">NOTA:</div>
                                                    <div className="et-nota">{obsMostrar}</div>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="et-bultos-box">
                                        <div className="et-bultos-tit">CANTIDAD DE BULTOS</div>
                                        <div className="et-bultos-num">
                                            {`${nroBulto} / ${totalBultos}`}
                                        </div>
                                        <div className="et-bultos-sub">
                                            {`BULTO ${nroBulto} DE ${totalBultos}`}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            <style jsx global>{`
                .et-envoltura { background: #333; min-height: 100vh; padding: 14px; font-family: Arial, Helvetica, sans-serif; }
                .et-barra { max-width: 8in; margin: 0 auto 10px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; color: #fff; font-size: 13px; }
                .et-barra-controles { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
                .et-barra button { padding: 5px 12px; font-weight: 700; cursor: pointer; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; color: #0b1b3d; }
                .et-btn-primario { background: #0f766e !important; color: #fff !important; border-color: #0f766e !important; }

                .et-editor {
                    max-width: 8in;
                    margin: 0 auto 14px;
                    background: #f8fafc;
                    color: #0f172a;
                    border: 1px solid #cbd5e1;
                    border-radius: 10px;
                    padding: 12px 14px;
                    box-sizing: border-box;
                }
                .et-editor-head {
                    display: flex;
                    flex-wrap: wrap;
                    justify-content: space-between;
                    align-items: center;
                    gap: 8px;
                    font-size: 12.5px;
                    margin-bottom: 10px;
                }
                .et-editor-head span { color: #475569; font-size: 12px; }
                .et-editor-reset {
                    padding: 4px 10px;
                    font-size: 12px;
                    font-weight: 700;
                    border-radius: 6px;
                    border: 1px solid #cbd5e1;
                    background: #fff;
                    color: #334155;
                    cursor: pointer;
                }
                .et-editor-grid {
                    display: grid;
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                    gap: 8px 10px;
                }
                .et-field {
                    display: flex;
                    flex-direction: column;
                    gap: 3px;
                    font-size: 11px;
                    font-weight: 700;
                    color: #334155;
                }
                .et-span-2 { grid-column: span 2; }
                .et-field input, .et-field textarea {
                    width: 100%;
                    box-sizing: border-box;
                    padding: 6px 8px;
                    border: 1px solid #cbd5e1;
                    border-radius: 6px;
                    font-family: inherit;
                    font-size: 12.5px;
                    color: #0f172a;
                    background: #fff;
                }
                .et-field textarea { resize: vertical; }
                @media (max-width: 720px) {
                    .et-editor-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
                }

                .et-lista { display: flex; flex-direction: column; gap: 14px; }

                .et-hoja {
                    width: 8in;
                    height: 5.5in;
                    margin: 0 auto;
                    background: #fff;
                    color: #000;
                    box-shadow: 0 0 12px rgba(0, 0, 0, 0.45);
                    padding: 0.28in 0.3in;
                    box-sizing: border-box;
                    overflow: hidden;
                }

                .et-marco {
                    width: 100%;
                    height: 100%;
                    border: 2px solid #0b1b3d;
                    border-radius: 10px;
                    padding: 0.22in 0.26in;
                    box-sizing: border-box;
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    gap: 10px;
                }

                .et-membrete {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 12px;
                    border-bottom: 2px solid #0b1b3d;
                    padding-bottom: 10px;
                }

                .et-membrete-izq {
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    min-width: 0;
                    flex: 1;
                }

                .et-logo {
                    width: 68px;
                    height: 68px;
                    object-fit: contain;
                    flex-shrink: 0;
                }

                .et-empresa { font-size: 20px; font-weight: 900; color: #0b1b3d; letter-spacing: 0.4px; line-height: 1.1; }
                .et-razon { font-size: 11px; font-weight: 700; color: #1e293b; margin-top: 2px; }
                .et-emp-dir { font-size: 9.5px; color: #475569; line-height: 1.25; margin-top: 2px; }

                .et-doc-box {
                    text-align: right;
                    flex-shrink: 0;
                    border-left: 1.5px solid #cbd5e1;
                    padding-left: 14px;
                }

                .et-doc-tit { font-size: 11px; font-weight: 800; color: #0f766e; letter-spacing: 0.8px; }
                .et-doc-num { font-size: 18px; font-weight: 900; color: #0b1b3d; margin-top: 2px; }
                .et-doc-fecha { font-size: 11px; font-weight: 600; color: #475569; margin-top: 2px; }

                .et-envia {
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    background: #f1f5f9;
                    border: 1px solid #cbd5e1;
                    border-radius: 6px;
                    padding: 7px 12px;
                }

                .et-envia-val { font-size: 14px; font-weight: 800; color: #0b1b3d; }

                .et-cuerpo {
                    flex: 1;
                    display: flex;
                    gap: 14px;
                    min-height: 0;
                    align-items: stretch;
                }

                .et-recibe {
                    flex: 1;
                    min-width: 0;
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    gap: 8px;
                }

                .et-campo { min-width: 0; }
                .et-etiqueta { font-size: 10.5px; font-weight: 800; color: #475569; letter-spacing: 0.6px; text-transform: uppercase; }
                .et-recibe-nombre { font-size: 20px; font-weight: 900; color: #000; line-height: 1.15; margin-top: 2px; word-break: break-word; }
                .et-rif { font-size: 12px; font-weight: 700; color: #334155; margin-top: 2px; }
                .et-direccion {
                    font-size: 13.5px;
                    font-weight: 600;
                    color: #0f172a;
                    line-height: 1.3;
                    margin-top: 2px;
                    display: -webkit-box;
                    -webkit-line-clamp: 3;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                }

                .et-fila-doble { display: flex; gap: 18px; flex-wrap: wrap; }
                .et-tlf { font-size: 15px; font-weight: 800; color: #000; margin-top: 2px; }
                .et-transporte { font-size: 13px; font-weight: 700; color: #0f766e; margin-top: 2px; }
                .et-nota { font-size: 12.5px; font-weight: 800; color: #b91c1c; margin-top: 2px; }

                .et-bultos-box {
                    width: 1.85in;
                    flex-shrink: 0;
                    border: 2.5px solid #0b1b3d;
                    border-radius: 10px;
                    background: #f8fafc;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    text-align: center;
                    padding: 10px;
                }

                .et-bultos-tit { font-size: 11px; font-weight: 800; color: #0b1b3d; letter-spacing: 0.5px; }
                .et-bultos-num { font-size: 40px; font-weight: 900; color: #0b1b3d; line-height: 1.05; margin: 8px 0 6px; white-space: nowrap; }
                .et-bultos-sub { font-size: 11px; font-weight: 800; color: #475569; letter-spacing: 0.8px; }

                @media print {
                    @page { size: letter portrait; margin: 0 !important; }
                    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
                    body * { visibility: hidden !important; }
                    header, nav, .et-barra, .et-editor { display: none !important; }
                    main { padding: 0 !important; margin: 0 !important; }
                    #print-section, #print-section * { visibility: visible !important; }
                    .et-envoltura { padding: 0 !important; background: transparent !important; min-height: 0 !important; }
                    .et-lista { display: block !important; gap: 0 !important; }
                    .et-hoja-wrap { width: auto !important; height: auto !important; overflow: visible !important; margin: 0 !important; page-break-after: always; break-after: page; }
                    .et-hoja-wrap:last-child { page-break-after: auto; break-after: auto; }
                    #print-section { position: relative !important; margin: 0 !important; padding: 0 !important; }
                    .et-hoja { margin: 0 0 0 0.25in !important; box-shadow: none !important; transform: none !important; }
                    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                }
            `}</style>
        </div>
    );
}
