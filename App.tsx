import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    KeyboardAvoidingView,
    Linking,
    Modal,
    Platform,
    SafeAreaView,
    ScrollView,
    Share,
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

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://tms.splogsystem.com.br/api').replace(/\/$/, '');

function fetchComTimeout(url: string, options: RequestInit = {}, ms = 20000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

type Resultado = {
    sequencia: number;
    numeroManifesto: string;
    numeroNota: string;
    codigoHistoricoUltimo?: number | string;
    jaLido?: boolean;
    cadastradoBrudam?: boolean;
    gravadoArquivo?: boolean;
    mostrarNaLista?: boolean;
};

type BuscaResponse = {
    ok: boolean;
    resultados?: Resultado[];
    qtdManifesto?: number;
    error?: string;
    message?: string;
    codigoHistoricoUltimo?: number | string;
    jaLido?: boolean;
    cadastradoBrudam?: boolean;
    gravadoArquivo?: boolean;
    mostrarNaLista?: boolean;
    numeroNota?: string;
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

type NotaProcessada = {
    mensagem: string;
    status: 'lista' | 'arquivo' | 'ja_lido';
};

function normalizarNota(valor: string) {
    return valor.trim().toUpperCase();
}

function falar(msg: string) {
    try {
        Speech.speak(msg, { language: 'pt-BR', rate: 1.0 });
    } catch {
        // ignora se TTS nao estiver disponivel
    }
}

export default function App() {
    const [token, setToken] = useState<string | null>(null);
    const [initLoading, setInitLoading] = useState(true);
    const [termo, setTermo] = useState('');
    const [buscando, setBuscando] = useState(false);
    const [buscaErro, setBuscaErro] = useState('');
    const [manifestoInfo, setManifestoInfo] = useState<ManifestoInfo | null>(null);
    const [listaLida, setListaLida] = useState<ItemLido[]>([]);
    const [scannerAtivo, setScannerAtivo] = useState(false);
    const [permission, requestPermission] = useCameraPermissions();

    const scannedRef = useRef(false);
    const inputRef = useRef<TextInput>(null);
    const notasProcessadasRef = useRef<Record<string, NotaProcessada>>({});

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
        notasProcessadasRef.current = {};
        autoLogin();
    }

    function limparConferencia() {
        setListaLida([]);
        setManifestoInfo(null);
        setBuscaErro('');
        setTermo('');
        notasProcessadasRef.current = {};
    }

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

    async function buscar(valor?: string) {
        const v = (valor ?? termo).trim();
        if (!v) return;
        setTermo('');
        chamarAPI(v, 'auto');
    }

    function onChangeTermo(texto: string) {
        // Leitores externos (bluetooth/USB) enviam o codigo seguido de um
        // terminador (Enter/Tab) que chega aqui como \n, \r ou \t no texto.
        const posTerminador = texto.search(/[\n\r\t]/);
        if (posTerminador >= 0) {
            const valor = texto.slice(0, posTerminador).trim();
            setTermo('');
            if (valor) chamarAPI(valor, 'auto');
            return;
        }
        setTermo(texto);
    }

    async function enviarListaWhatsApp() {
        if (listaLida.length === 0) return;

        const linhas = listaLida
            .slice()
            .sort((a, b) => a.sequencia - b.sequencia)
            .map(item => `${item.sequencia} - ${item.nota}`)
            .join('\n');

        const cabecalho = manifestoInfo
            ? `Conferencia de Rotas\nManifesto: ${manifestoInfo.numero}\nLido: ${lidoCount}/${manifestoInfo.qtdTotal}\n\n`
            : `Conferencia de Rotas\n\n`;

        const texto = `${cabecalho}${linhas}`;
        const url = `whatsapp://send?text=${encodeURIComponent(texto)}`;

        try {
            await Linking.openURL(url);
        } catch {
            try {
                await Share.share({ message: texto });
            } catch {
                // usuario cancelou o compartilhamento
            }
        }
    }

    async function chamarAPI(v: string, tipo: 'auto' | 'chave_nfe') {
        if (!token) return;

        const notaConsultada = normalizarNota(v);
        const notaJaProcessada = notasProcessadasRef.current[notaConsultada];

        if (notaJaProcessada) {
            setBuscaErro(notaJaProcessada.mensagem);
            falar(notaJaProcessada.status === 'arquivo' ? 'Documento ja gravado no arquivo' : 'Nota ja lida');
            return;
        }

        setBuscando(true);
        setBuscaErro('');

        try {
            const url = `${API_URL}/conferencia/buscar?termo=${encodeURIComponent(v)}&tipo=${tipo}`;
            const res = await fetchComTimeout(url, { headers: { Authorization: `Bearer ${token}` } }, 20000);
            const data = (await res.json()) as BuscaResponse;

            if (res.status === 401) {
                sair();
                return;
            }

            const resultadoPrincipal = data.resultados?.[0];
            const nota = normalizarNota(data.numeroNota || resultadoPrincipal?.numeroNota || v);
            const codigoHistoricoUltimo = Number(data.codigoHistoricoUltimo ?? resultadoPrincipal?.codigoHistoricoUltimo ?? 0);
            const jaLidoNoBrudam = data.jaLido === true || resultadoPrincipal?.jaLido === true || codigoHistoricoUltimo === 711;
            const gravadoSomenteArquivo = data.gravadoArquivo === true
                || resultadoPrincipal?.gravadoArquivo === true
                || data.cadastradoBrudam === false
                || resultadoPrincipal?.cadastradoBrudam === false;

            if (jaLidoNoBrudam) {
                const mensagem = `Nota ${nota} ja foi lida.`;
                notasProcessadasRef.current[nota] = { mensagem, status: 'ja_lido' };
                setBuscaErro(mensagem);
                falar('Nota ja lida');
                return;
            }

            if (gravadoSomenteArquivo && (!res.ok || !data.ok || data.mostrarNaLista === false || resultadoPrincipal?.mostrarNaLista === false)) {
                const mensagem = data.message ?? data.error ?? `Documento ${nota} nao cadastrado no Brudam. Gravado no arquivo.`;
                notasProcessadasRef.current[nota] = { mensagem, status: 'arquivo' };
                setBuscaErro(mensagem);
                falar('Documento gravado no arquivo');
                return;
            }

            if (!res.ok || !data.ok) {
                const msgErro = data.error ?? 'Documento nao encontrado na roteirizacao.';
                setBuscaErro(msgErro);
                if (tipo === 'chave_nfe') {
                    falar('Codigo de barras nao cadastrado');
                } else {
                    falar('Nao cadastrado');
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

            if (manifestoInfo && r.numeroManifesto !== manifestoInfo.numero) {
                const msgManifesto = `Este documento nao pertence ao manifesto em leitura. Ele pertence ao manifesto ${r.numeroManifesto}.`;
                setBuscaErro(msgManifesto);
                falar(`Este documento nao pertence ao manifesto. E do manifesto ${r.numeroManifesto}`);
                return;
            }

            const jaCadastrado = listaLida.some(item => item.nota === nota);
            if (jaCadastrado) {
                const mensagem = `Nota ${nota} ja foi conferida neste manifesto.`;
                notasProcessadasRef.current[nota] = { mensagem, status: 'ja_lido' };
                setBuscaErro(mensagem);
                falar('Nota ja conferida');
                return;
            }

            if (!manifestoInfo || manifestoInfo.numero !== r.numeroManifesto) {
                setManifestoInfo({ numero: r.numeroManifesto, qtdTotal: data.qtdManifesto ?? 0 });
            } else if (data.qtdManifesto && data.qtdManifesto !== manifestoInfo.qtdTotal) {
                setManifestoInfo(prev => (prev ? { ...prev, qtdTotal: data.qtdManifesto ?? prev.qtdTotal } : prev));
            }

            setListaLida(prev => [{ nota, sequencia: r.sequencia, numeroManifesto: r.numeroManifesto }, ...prev]);
            notasProcessadasRef.current[nota] = {
                mensagem: `Nota ${nota} ja foi lida.`,
                status: 'lista',
            };

            falar(`Numero da rota ${r.sequencia}`);
        } catch {
            const msg = 'Erro de conexao. Verifique se o servidor esta acessivel.';
            setBuscaErro(msg);
            falar('Erro de conexao');
        } finally {
            setBuscando(false);
        }
    }

    const lidoCount = manifestoInfo
        ? listaLida.filter(item => item.numeroManifesto === manifestoInfo.numero).length
        : listaLida.length;

    const aLerCount = manifestoInfo ? Math.max(0, manifestoInfo.qtdTotal - lidoCount) : 0;

    if (initLoading) {
        return (
            <View style={styles.center}>
                <StatusBar barStyle="light-content" backgroundColor="#0a1929" />
                <Image source={require('./assets/icon-square.png')} style={styles.loadingLogo} resizeMode="contain" />
                <ActivityIndicator color="#4fc3f7" size="large" />
                <Text style={styles.loadingText}>Conectando...</Text>
            </View>
        );
    }

    if (!token) {
        return (
            <View style={styles.center}>
                <StatusBar barStyle="light-content" backgroundColor="#0a1929" />
                <Image source={require('./assets/icon-square.png')} style={styles.offlineLogo} resizeMode="contain" />
                <Text style={styles.offlineText}>
                    Nao foi possivel conectar ao servidor.
                </Text>
                <TouchableOpacity onPress={autoLogin} style={styles.retryBtn}>
                    <Text style={styles.retryBtnText}>Tentar novamente</Text>
                </TouchableOpacity>
            </View>
        );
    }

    return (
        <SafeAreaView style={styles.root}>
            <StatusBar barStyle="light-content" backgroundColor="#0a1929" />

            <View style={styles.topBar}>
                <View style={styles.topBarLeft}>
                    <Image source={require('./assets/icon-square.png')} style={styles.topBarLogo} resizeMode="contain" />
                    <Text style={styles.topBarTitle}>CONFERENCIA DE ROTAS</Text>
                </View>
                <TouchableOpacity onPress={sair} style={styles.sairBtnWrap}>
                    <Text style={styles.sairBtnText}>Sair</Text>
                </TouchableOpacity>
            </View>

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
                    <View style={styles.card}>
                        <Text style={styles.fieldLabel}>Numero Nota ou Minuta</Text>
                        <View style={styles.row}>
                            <TextInput
                                ref={inputRef}
                                style={[styles.input, { flex: 1 }]}
                                value={termo}
                                onChangeText={onChangeTermo}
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
                                    : <Text style={styles.searchBtnText}>OK</Text>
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
                                <Text style={styles.scanBtnIcon}>[]</Text>
                                <Text style={styles.scanBtnText}>Escanear Codigo</Text>
                            </TouchableOpacity>
                            {listaLida.length > 0 && (
                                <TouchableOpacity style={styles.limparBtn} onPress={limparConferencia} activeOpacity={0.85}>
                                    <Text style={styles.limparBtnText}>Limpar</Text>
                                </TouchableOpacity>
                            )}
                        </View>

                        {listaLida.length > 0 && (
                            <TouchableOpacity style={styles.whatsBtn} onPress={enviarListaWhatsApp} activeOpacity={0.85}>
                                <Text style={styles.whatsBtnText}>Enviar lista por WhatsApp</Text>
                            </TouchableOpacity>
                        )}
                    </View>

                    {buscaErro ? (
                        <View style={styles.erroCard}>
                            <Text style={styles.erroText}>Aviso: {buscaErro}</Text>
                        </View>
                    ) : null}

                    {listaLida.map((item, i) => (
                        <View key={`${item.nota}-${i}`} style={[styles.itemCard, i === 0 && styles.itemCardDestaque]}>
                            <Text style={styles.itemText}>
                                <Text style={styles.itemLabel}>Nota : </Text>
                                <Text style={styles.itemValor}>{item.nota}</Text>
                                {'   '}
                                <Text style={styles.itemLabel}>Rota Posicao : </Text>
                                <Text style={styles.itemRota}>{item.sequencia}</Text>
                            </Text>
                        </View>
                    ))}

                    {listaLida.length > 0 && (
                        <Text style={styles.footer}>v1.0.0 · TMS Conferencia · SplogSystem</Text>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>

            <Modal
                visible={scannerAtivo}
                animationType="slide"
                onRequestClose={() => setScannerAtivo(false)}
            >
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
                            <Text style={styles.scanHint}>Aponte para o codigo de barras</Text>
                        </View>
                    </View>
                    <TouchableOpacity style={styles.cancelBtn} onPress={() => setScannerAtivo(false)}>
                        <Text style={styles.cancelBtnText}>X Cancelar</Text>
                    </TouchableOpacity>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

const BG = '#0a1929';
const CARD_BG = '#0d2137';
const BORDER = '#1a3a5c';
const BRAND = '#0b7fcc';

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: BG },
    center: { flex: 1, backgroundColor: BG, justifyContent: 'center', alignItems: 'center' },
    loadingLogo: { width: 72, height: 72, borderRadius: 16, marginBottom: 20, opacity: 0.8 },
    loadingText: { color: '#4fc3f7', marginTop: 14, fontSize: 13 },
    offlineLogo: { width: 72, height: 72, borderRadius: 16, marginBottom: 20, opacity: 0.5 },
    offlineText: { color: '#fca5a5', fontSize: 14, marginBottom: 20, textAlign: 'center', paddingHorizontal: 32 },
    retryBtn: { backgroundColor: BRAND, paddingHorizontal: 32, paddingVertical: 14, borderRadius: 14 },
    retryBtnText: { color: '#042032', fontWeight: '800', fontSize: 15 },
    topBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: '#07182a',
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: BORDER,
    },
    topBarLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    topBarLogo: { width: 28, height: 28, borderRadius: 6 },
    topBarTitle: { fontSize: 13, fontWeight: '800', color: '#fff', letterSpacing: 1 },
    sairBtnWrap: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: BORDER },
    sairBtnText: { color: '#4fc3f7', fontSize: 12, fontWeight: '600' },
    manifestoBar: {
        backgroundColor: '#071e36',
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: BORDER,
    },
    manifestoText: { fontSize: 14, fontFamily: 'sans-serif', flexWrap: 'wrap' },
    manifestoLabel: { color: '#5a8ab0', fontSize: 14, fontFamily: 'sans-serif' },
    manifestoValor: { color: '#ffffff', fontSize: 14, fontFamily: 'sans-serif', fontWeight: '700' },
    manifestoALer: { color: '#fbbf24' },
    manifestoLido: { color: '#4ade80' },
    scrollContent: { padding: 16, paddingBottom: 80 },
    card: {
        backgroundColor: CARD_BG,
        borderRadius: 20,
        padding: 20,
        borderWidth: 1,
        borderColor: BORDER,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.4,
        shadowRadius: 14,
        elevation: 10,
        marginBottom: 12,
    },
    fieldLabel: { fontSize: 11, color: '#5a8ab0', textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 6 },
    row: { flexDirection: 'row', gap: 8 },
    input: {
        backgroundColor: BG,
        borderWidth: 1.5,
        borderColor: BORDER,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 13,
        color: '#fff',
        fontSize: 15,
    },
    searchBtn: { backgroundColor: BRAND, borderRadius: 12, width: 52, justifyContent: 'center', alignItems: 'center' },
    searchBtnDisabled: { opacity: 0.35 },
    searchBtnText: { fontSize: 14, fontWeight: '800', color: '#042032' },
    separator: { flexDirection: 'row', alignItems: 'center', marginVertical: 18 },
    sepLine: { flex: 1, height: 1, backgroundColor: BORDER },
    sepText: { color: '#3a607e', marginHorizontal: 14, fontSize: 13, fontWeight: '600' },
    botoesRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
    scanBtn: {
        backgroundColor: '#052e16',
        borderRadius: 14,
        paddingVertical: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        borderWidth: 1.5,
        borderColor: '#14532d',
    },
    scanBtnIcon: { fontSize: 22, color: '#4ade80' },
    scanBtnText: { color: '#4ade80', fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },
    limparBtn: {
        backgroundColor: '#2d0a0a',
        borderRadius: 14,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#7f1d1d',
    },
    limparBtnText: { color: '#fca5a5', fontSize: 13, fontWeight: '700' },
    whatsBtn: {
        backgroundColor: '#0d3321',
        borderRadius: 14,
        paddingVertical: 14,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#25d366',
        marginTop: 10,
    },
    whatsBtnText: { color: '#25d366', fontSize: 14, fontWeight: '800', letterSpacing: 0.3 },
    erroCard: {
        backgroundColor: '#2d0a0a',
        borderRadius: 12,
        padding: 14,
        borderWidth: 1,
        borderColor: '#7f1d1d',
        marginBottom: 12,
    },
    erroText: { color: '#fca5a5', fontSize: 13, lineHeight: 18 },
    itemCard: {
        backgroundColor: CARD_BG,
        borderRadius: 10,
        marginBottom: 6,
        borderWidth: 1,
        borderColor: BORDER,
        paddingHorizontal: 14,
        paddingVertical: 10,
    },
    itemCardDestaque: { borderColor: '#0b7fcc', backgroundColor: '#0d2a40' },
    itemText: { fontFamily: 'sans-serif' },
    itemLabel: { color: '#5a8ab0', fontSize: 14, fontFamily: 'sans-serif' },
    itemValor: { color: '#ffffff', fontSize: 16, fontFamily: 'sans-serif', fontWeight: '700' },
    itemRota: { color: '#4fc3f7', fontSize: 20, fontFamily: 'sans-serif', fontWeight: '900' },
    scanScreen: { flex: 1, backgroundColor: '#000' },
    scanMiraWrap: { ...StyleSheet.absoluteFillObject },
    scanTopBlur: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMiraRow: { flexDirection: 'row', height: 100 },
    scanSideBlur: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMira: { width: 320, height: 100, position: 'relative' },
    scanBottomBlur: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        paddingTop: 16,
    },
    scanHint: { color: '#4fc3f7', fontSize: 14, letterSpacing: 0.5 },
    corner: { position: 'absolute', width: 26, height: 26, borderColor: '#4fc3f7', borderWidth: 3 },
    tl: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 4 },
    tr: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 4 },
    bl: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 4 },
    br: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 4 },
    cancelBtn: {
        position: 'absolute',
        bottom: 44,
        alignSelf: 'center',
        backgroundColor: 'rgba(10,25,41,0.9)',
        paddingHorizontal: 40,
        paddingVertical: 14,
        borderRadius: 32,
        borderWidth: 1,
        borderColor: BORDER,
    },
    cancelBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
    footer: { textAlign: 'center', color: '#1e3a52', fontSize: 11, marginTop: 12 },
});
