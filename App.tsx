import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    KeyboardAvoidingView,
    Platform,
    SafeAreaView,
    ScrollView,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Speech from 'expo-speech';

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://192.168.0.10:3000/api').replace(/\/$/, '');

function fetchComTimeout(url: string, options: RequestInit = {}, ms = 20000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

type Resultado = {
    sequencia: number;
    numeroManifesto: string;
    numeroNota: string;
};

type ItemLido = {
    nota: string;
    sequencia: number;
    numeroManifesto: string;
};

type ManifestoInfo = {
    numero: string;
    qtdTotal: number;
};

function falar(msg: string) {
    try {
        Speech.speak(msg, { language: 'pt-BR', rate: 1.0 });
    } catch {
        // ignora se TTS não disponível
    }
}

// ── App principal ─────────────────────────────────────────────────────────────
export default function App() {
    const [token, setToken] = useState<string | null>(null);
    const [initLoading, setInitLoading] = useState(true);

    // Busca
    const [termo, setTermo] = useState('');
    const [buscando, setBuscando] = useState(false);
    const [buscaErro, setBuscaErro] = useState('');

    // Manifesto e lista acumulada
    const [manifestoInfo, setManifestoInfo] = useState<ManifestoInfo | null>(null);
    const [listaLida, setListaLida] = useState<ItemLido[]>([]);

    // Scanner
    const [scannerAtivo, setScannerAtivo] = useState(false);
    const [permission, requestPermission] = useCameraPermissions();
    const scannedRef = useRef(false);

    const inputRef = useRef<TextInput>(null);

    useEffect(() => {
        autoLogin();
    }, []);


    async function autoLogin() {
        setInitLoading(true);
        try {
            const res = await fetchComTimeout(`${API_URL}/auth/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ login: 'combo', password: '123456' }),
            }, 15000);
            const data = (await res.json()) as { ok: boolean; token?: string };
            if (data.ok && data.token) {
                await AsyncStorage.setItem('tms_conferencia_token', data.token);
                setToken(data.token);
            } else {
                setToken(null);
            }
        } catch {
            setToken(null);
        } finally {
            setInitLoading(false);
        }
    }

    async function sair() {
        await AsyncStorage.removeItem('tms_conferencia_token');
        setListaLida([]);
        setManifestoInfo(null);
        setTermo('');
        setBuscaErro('');
        autoLogin();
    }

    function limparConferencia() {
        setListaLida([]);
        setManifestoInfo(null);
        setBuscaErro('');
        setTermo('');
    }

    // ── Scanner ───────────────────────────────────────────────────────────────

    async function abrirScanner() {
        if (!permission?.granted) {
            const result = await requestPermission();
            if (!result.granted) return;
        }
        scannedRef.current = false;
        setScannerAtivo(true);
    }

    function onBarcodeScanned({ data }: { data: string }) {
        if (scannedRef.current) return;
        scannedRef.current = true;
        setScannerAtivo(false);
        chamarAPI(data.trim(), 'chave_nfe');
    }

    // ── Busca ─────────────────────────────────────────────────────────────────

    async function buscar(valor?: string) {
        const v = (valor ?? termo).trim();
        if (!v) return;
        setTermo('');
        chamarAPI(v, 'auto');
    }

    async function chamarAPI(v: string, tipo: 'auto' | 'chave_nfe') {
        if (!token) return;
        setBuscando(true);
        setBuscaErro('');
        try {
            const url = `${API_URL}/conferencia/buscar?termo=${encodeURIComponent(v)}&tipo=${tipo}`;
            const res = await fetchComTimeout(url, { headers: { Authorization: `Bearer ${token}` } }, 20000);
            const data = (await res.json()) as { ok: boolean; resultados?: Resultado[]; qtdManifesto?: number; error?: string };

            if (res.status === 401) { sair(); return; }

            if (!res.ok || !data.ok) {
                const msgErro = data.error ?? 'Documento não encontrado na Roteirização.';
                setBuscaErro(msgErro);
                if (tipo === 'chave_nfe') {
                    falar('Código de barras não cadastrado');
                } else {
                    falar('Não cadastrado');
                }
                return;
            }

            const resultados = data.resultados ?? [];
            if (resultados.length === 0) {
                setBuscaErro('Nenhum resultado encontrado.');
                falar('Leitura errada');
                return;
            }

            const r = resultados[0];
            const nota = r.numeroNota || v;

            // Verifica se é do manifesto correto
            if (manifestoInfo && r.numeroManifesto !== manifestoInfo.numero) {
                const msgManifesto = `Este Documento não Pertence ao Manifesto que você está lendo é do Manifesto ${r.numeroManifesto}`;
                setBuscaErro(msgManifesto);
                falar(`Este Documento não Pertence ao Manifesto. É do Manifesto ${r.numeroManifesto}`);
                return;
            }

            // Verifica duplicata
            const jaCadastrado = listaLida.some(item => item.nota === nota);
            if (jaCadastrado) {
                setBuscaErro(`Nota ${nota} já foi conferida neste manifesto.`);
                falar('Nota já conferida');
                return;
            }

            // Atualiza manifesto se necessário
            if (!manifestoInfo || manifestoInfo.numero !== r.numeroManifesto) {
                setManifestoInfo({ numero: r.numeroManifesto, qtdTotal: data.qtdManifesto ?? 0 });
            } else if (data.qtdManifesto && data.qtdManifesto !== manifestoInfo.qtdTotal) {
                setManifestoInfo(prev => prev ? { ...prev, qtdTotal: data.qtdManifesto! } : null);
            }

            // Adiciona à lista (mais recente no topo)
            setListaLida(prev => [{ nota, sequencia: r.sequencia, numeroManifesto: r.numeroManifesto }, ...prev]);

            // Fala a posição da rota em voz
            falar(`Número da Rota ${r.sequencia}`);

        } catch {
            const msg = 'Erro de conexão. Verifique se o servidor está acessível.';
            setBuscaErro(msg);
            falar('Erro de conexão');
        } finally {
            setBuscando(false);
        }
    }

    // ── Computed ──────────────────────────────────────────────────────────────

    const lidoCount = manifestoInfo
        ? listaLida.filter(i => i.numeroManifesto === manifestoInfo.numero).length
        : listaLida.length;

    const aLerCount = manifestoInfo ? Math.max(0, manifestoInfo.qtdTotal - lidoCount) : 0;

    // ── Loading / sem token ───────────────────────────────────────────────────

    if (initLoading) {
        return (
            <View style={styles.center}>
                <StatusBar barStyle="light-content" backgroundColor="#0a1929" />
                <Image source={require('./assets/icon-square.png')} style={{ width: 72, height: 72, borderRadius: 16, marginBottom: 20, opacity: 0.8 }} resizeMode="contain" />
                <ActivityIndicator color="#4fc3f7" size="large" />
                <Text style={{ color: '#4fc3f7', marginTop: 14, fontSize: 13 }}>Conectando...</Text>
            </View>
        );
    }

    if (!token) {
        return (
            <View style={styles.center}>
                <StatusBar barStyle="light-content" backgroundColor="#0a1929" />
                <Image source={require('./assets/icon-square.png')} style={{ width: 72, height: 72, borderRadius: 16, marginBottom: 20, opacity: 0.5 }} resizeMode="contain" />
                <Text style={{ color: '#fca5a5', fontSize: 14, marginBottom: 20, textAlign: 'center', paddingHorizontal: 32 }}>
                    Não foi possível conectar ao servidor.
                </Text>
                <TouchableOpacity onPress={autoLogin} style={{ backgroundColor: BRAND, paddingHorizontal: 32, paddingVertical: 14, borderRadius: 14 }}>
                    <Text style={{ color: '#042032', fontWeight: '800', fontSize: 15 }}>Tentar novamente</Text>
                </TouchableOpacity>
            </View>
        );
    }

    // ── Tela do scanner ───────────────────────────────────────────────────────

    if (scannerAtivo) {
        return (
            <View style={styles.scanScreen}>
                <StatusBar barStyle="light-content" backgroundColor="#000" />
                <CameraView
                    style={StyleSheet.absoluteFillObject}
                    facing="back"
                    onBarcodeScanned={onBarcodeScanned}
                    barcodeScannerSettings={{
                        barcodeTypes: ['code128', 'code39', 'qr', 'ean13', 'ean8', 'datamatrix', 'pdf417'],
                    }}
                />
                <View style={styles.scanMiraWrap}>
                    <View style={styles.scanTopBlur} />
                    <View style={styles.scanMiraRow}>
                        <View style={styles.scanSideBlur} />
                        <View style={styles.scanMira}>
                            <View style={[styles.corner, styles.tl]} />
                            <View style={[styles.corner, styles.tr]} />
                            <View style={[styles.corner, styles.bl]} />
                            <View style={[styles.corner, styles.br]} />
                        </View>
                        <View style={styles.scanSideBlur} />
                    </View>
                    <View style={styles.scanBottomBlur}>
                        <Text style={styles.scanHint}>Aponte para o código de barras</Text>
                    </View>
                </View>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setScannerAtivo(false)}>
                    <Text style={styles.cancelBtnText}>✕  Cancelar</Text>
                </TouchableOpacity>
            </View>
        );
    }

    // ── Tela principal ────────────────────────────────────────────────────────

    return (
        <SafeAreaView style={styles.root}>
            <StatusBar barStyle="light-content" backgroundColor="#0a1929" />

            {/* Top bar */}
            <View style={styles.topBar}>
                <View style={styles.topBarLeft}>
                    <Image source={require('./assets/icon-square.png')} style={styles.topBarLogo} resizeMode="contain" />
                    <Text style={styles.topBarTitle}>CONFERÊNCIA DE ROTAS</Text>
                </View>
                <TouchableOpacity onPress={sair} style={styles.sairBtnWrap}>
                    <Text style={styles.sairBtnText}>Sair</Text>
                </TouchableOpacity>
            </View>

            {/* Barra do manifesto */}
            {manifestoInfo && (
                <View style={styles.manifestoBar}>
                    <Text style={styles.manifestoText}>
                        <Text style={styles.manifestoLabel}>Manifesto : </Text>
                        <Text style={styles.manifestoValor}>{manifestoInfo.numero}</Text>
                        {'   '}
                        <Text style={styles.manifestoLabel}>Qtde : </Text>
                        <Text style={styles.manifestoValor}>{manifestoInfo.qtdTotal}</Text>
                        {'   '}
                        <Text style={styles.manifestoLabel}>A Ler : </Text>
                        <Text style={[styles.manifestoValor, aLerCount > 0 && styles.manifestoALer]}>{aLerCount}</Text>
                        {'   '}
                        <Text style={styles.manifestoLabel}>Lido : </Text>
                        <Text style={[styles.manifestoValor, styles.manifestoLido]}>{lidoCount}</Text>
                    </Text>
                </View>
            )}

            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.scrollContent}
                    keyboardShouldPersistTaps="handled"
                >
                    {/* Card de busca */}
                    <View style={styles.card}>
                        <Text style={styles.fieldLabel}>Número Nota ou Minuta</Text>
                        <View style={styles.row}>
                            <TextInput
                                ref={inputRef}
                                style={[styles.input, { flex: 1 }]}
                                value={termo}
                                onChangeText={setTermo}
                                placeholder="Digite ou escaneie..."
                                placeholderTextColor="#3a607e"
                                onSubmitEditing={() => buscar()}
                                returnKeyType="search"
                                autoCorrect={false}
                                autoCapitalize="characters"
                                clearButtonMode="while-editing"
                            />
                            <TouchableOpacity
                                style={[styles.searchBtn, (!termo.trim() || buscando) && styles.searchBtnDisabled]}
                                onPress={() => buscar()}
                                disabled={!termo.trim() || buscando}
                                activeOpacity={0.8}
                            >
                                {buscando
                                    ? <ActivityIndicator color="#042032" size="small" />
                                    : <Text style={styles.searchBtnText}>🔍</Text>
                                }
                            </TouchableOpacity>
                        </View>

                        <View style={styles.separator}>
                            <View style={styles.sepLine} />
                            <Text style={styles.sepText}>ou</Text>
                            <View style={styles.sepLine} />
                        </View>

                        <View style={styles.botoesRow}>
                            <TouchableOpacity style={[styles.scanBtn, { flex: 1 }]} onPress={abrirScanner} activeOpacity={0.85}>
                                <Text style={styles.scanBtnIcon}>📷</Text>
                                <Text style={styles.scanBtnText}>Escanear Código</Text>
                            </TouchableOpacity>
                            {listaLida.length > 0 && (
                                <TouchableOpacity style={styles.limparBtn} onPress={limparConferencia} activeOpacity={0.85}>
                                    <Text style={styles.limparBtnText}>🗑 Limpar</Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>

                    {/* Erro de busca */}
                    {buscaErro ? (
                        <View style={styles.erroCard}>
                            <Text style={styles.erroText}>⚠  {buscaErro}</Text>
                        </View>
                    ) : null}

                    {/* Lista de itens lidos */}
                    {listaLida.map((item, i) => (
                        <View key={i} style={[styles.itemCard, i === 0 && styles.itemCardDestaque]}>
                            <Text style={styles.itemText}>
                                <Text style={styles.itemLabel}>Nota : </Text>
                                <Text style={styles.itemValor}>{item.nota}</Text>
                                {'   '}
                                <Text style={styles.itemLabel}>Rota Posição : </Text>
                                <Text style={styles.itemRota}>{item.sequencia}</Text>
                            </Text>
                        </View>
                    ))}

                    {listaLida.length > 0 && (
                        <Text style={styles.footer}>v1.0.0 · TMS Conferência · SplogSystem</Text>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

// ── Estilos ───────────────────────────────────────────────────────────────────

const BG      = '#0a1929';
const CARD_BG = '#0d2137';
const BORDER  = '#1a3a5c';
const BRAND   = '#0b7fcc';

const styles = StyleSheet.create({
    root:   { flex: 1, backgroundColor: BG },
    center: { flex: 1, backgroundColor: BG, justifyContent: 'center', alignItems: 'center' },

    // Top bar
    topBar: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        backgroundColor: '#07182a', paddingHorizontal: 16, paddingVertical: 14,
        borderBottomWidth: 1, borderBottomColor: BORDER,
    },
    topBarLeft:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
    topBarLogo:  { width: 28, height: 28, borderRadius: 6 },
    topBarTitle: { fontSize: 13, fontWeight: '800', color: '#fff', letterSpacing: 1 },
    sairBtnWrap: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: BORDER },
    sairBtnText: { color: '#4fc3f7', fontSize: 12, fontWeight: '600' },

    // Barra do manifesto
    manifestoBar: {
        backgroundColor: '#071e36',
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: BORDER,
    },
    manifestoText:  { fontSize: 14, fontFamily: 'sans-serif', flexWrap: 'wrap' },
    manifestoLabel: { color: '#5a8ab0', fontSize: 14, fontFamily: 'sans-serif' },
    manifestoValor: { color: '#ffffff', fontSize: 14, fontFamily: 'sans-serif', fontWeight: '700' },
    manifestoALer:  { color: '#fbbf24' },
    manifestoLido:  { color: '#4ade80' },

    scrollContent: { padding: 16, paddingBottom: 80 },

    // Card de busca
    card: {
        backgroundColor: CARD_BG, borderRadius: 20, padding: 20,
        borderWidth: 1, borderColor: BORDER,
        shadowColor: '#000', shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.4, shadowRadius: 14, elevation: 10,
        marginBottom: 12,
    },
    fieldLabel: { fontSize: 11, color: '#5a8ab0', textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 6 },
    row:        { flexDirection: 'row', gap: 8 },
    input: {
        backgroundColor: BG, borderWidth: 1.5, borderColor: BORDER, borderRadius: 12,
        paddingHorizontal: 14, paddingVertical: 13, color: '#fff', fontSize: 15,
    },
    searchBtn:         { backgroundColor: BRAND, borderRadius: 12, width: 52, justifyContent: 'center', alignItems: 'center' },
    searchBtnDisabled: { opacity: 0.35 },
    searchBtnText:     { fontSize: 20 },

    separator: { flexDirection: 'row', alignItems: 'center', marginVertical: 18 },
    sepLine:   { flex: 1, height: 1, backgroundColor: BORDER },
    sepText:   { color: '#3a607e', marginHorizontal: 14, fontSize: 13, fontWeight: '600' },

    botoesRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },

    scanBtn: {
        backgroundColor: '#052e16', borderRadius: 14, paddingVertical: 16,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
        borderWidth: 1.5, borderColor: '#14532d',
    },
    scanBtnIcon: { fontSize: 22 },
    scanBtnText: { color: '#4ade80', fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },

    limparBtn: {
        backgroundColor: '#2d0a0a', borderRadius: 14, paddingHorizontal: 16,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        borderWidth: 1.5, borderColor: '#7f1d1d',
    },
    limparBtnText: { color: '#fca5a5', fontSize: 13, fontWeight: '700' },

    // Erro
    erroCard: {
        backgroundColor: '#2d0a0a', borderRadius: 12, padding: 14,
        borderWidth: 1, borderColor: '#7f1d1d', marginBottom: 12,
    },
    erroText: { color: '#fca5a5', fontSize: 13, lineHeight: 18 },

    // Item da lista lida
    itemCard: {
        backgroundColor: CARD_BG, borderRadius: 10, marginBottom: 6,
        borderWidth: 1, borderColor: BORDER,
        paddingHorizontal: 14, paddingVertical: 10,
    },
    itemCardDestaque: {
        borderColor: '#0b7fcc', backgroundColor: '#0d2a40',
    },
    itemText:  { fontFamily: 'sans-serif' },
    itemLabel: { color: '#5a8ab0', fontSize: 14, fontFamily: 'sans-serif' },
    itemValor: { color: '#ffffff', fontSize: 16, fontFamily: 'sans-serif', fontWeight: '700' },
    itemRota:  { color: '#4fc3f7', fontSize: 20, fontFamily: 'sans-serif', fontWeight: '900' },

    // Scanner
    scanScreen:   { flex: 1, backgroundColor: '#000' },
    scanMiraWrap: { ...StyleSheet.absoluteFillObject },
    scanTopBlur:  { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMiraRow:  { flexDirection: 'row', height: 100 },
    scanSideBlur: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMira:     { width: 320, height: 100, position: 'relative' },
    scanBottomBlur: {
        flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center', paddingTop: 16,
    },
    scanHint: { color: '#4fc3f7', fontSize: 14, letterSpacing: 0.5 },

    corner:  { position: 'absolute', width: 26, height: 26, borderColor: '#4fc3f7', borderWidth: 3 },
    tl: { top: 0, left: 0,   borderRightWidth: 0,  borderBottomWidth: 0, borderTopLeftRadius:     4 },
    tr: { top: 0, right: 0,  borderLeftWidth: 0,   borderBottomWidth: 0, borderTopRightRadius:    4 },
    bl: { bottom: 0, left: 0,  borderRightWidth: 0, borderTopWidth: 0,  borderBottomLeftRadius:  4 },
    br: { bottom: 0, right: 0, borderLeftWidth: 0,  borderTopWidth: 0,  borderBottomRightRadius: 4 },

    cancelBtn: {
        position: 'absolute', bottom: 44, alignSelf: 'center',
        backgroundColor: 'rgba(10,25,41,0.9)', paddingHorizontal: 40, paddingVertical: 14,
        borderRadius: 32, borderWidth: 1, borderColor: BORDER,
    },
    cancelBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },

    footer: { textAlign: 'center', color: '#1e3a52', fontSize: 11, marginTop: 12 },
});
