import React, { useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    KeyboardAvoidingView,
    Platform,
    SafeAreaView,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://192.168.0.10:3000/api').replace(/\/$/, '');

export default function App() {
    const [termo, setTermo] = useState('');
    const [scannerAtivo, setScannerAtivo] = useState(false);
    const [buscando, setBuscando] = useState(false);
    const [permission, requestPermission] = useCameraPermissions();
    const scannedRef = useRef(false);
    const inputRef = useRef<TextInput>(null);

    async function abrirScanner() {
        if (!permission?.granted) {
            const result = await requestPermission();
            if (!result.granted) {
                Alert.alert('Permissão necessária', 'Permita o acesso à câmera nas configurações do dispositivo.');
                return;
            }
        }
        scannedRef.current = false;
        setScannerAtivo(true);
    }

    function onBarcodeScanned({ data }: { data: string }) {
        if (scannedRef.current) return;
        scannedRef.current = true;
        setScannerAtivo(false);
        setTermo(data);
        buscar(data);
    }

    async function buscar(valor?: string) {
        const v = (valor ?? termo).trim();
        if (!v) return;
        setBuscando(true);
        try {
            const res = await fetch(`${API_URL}/conferencia/buscar?termo=${encodeURIComponent(v)}`, {
                cache: 'no-store',
            });
            const data = (await res.json()) as { ok: boolean; mensagem?: string; error?: string };
            if (!res.ok || !data.ok) {
                Alert.alert('Não encontrado', data.error ?? 'Nenhum resultado para este código.');
            } else {
                Alert.alert('Resultado', data.mensagem ?? 'Código encontrado.');
            }
        } catch {
            Alert.alert('Erro de conexão', 'Verifique se o servidor está acessível.');
        } finally {
            setBuscando(false);
        }
    }

    // ── Tela do scanner ──────────────────────────────────────────────────────────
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
                {/* mira de leitura */}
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

    // ── Tela principal ───────────────────────────────────────────────────────────
    return (
        <SafeAreaView style={styles.root}>
            <StatusBar barStyle="light-content" backgroundColor="#0a1929" />
            <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={styles.inner}
            >
                {/* Marca d'água */}
                <Image
                    source={require('./assets/icon-square.png')}
                    style={styles.watermark}
                    resizeMode="contain"
                />

                {/* Cabeçalho */}
                <View style={styles.header}>
                    <Image
                        source={require('./assets/icon-square.png')}
                        style={styles.logo}
                        resizeMode="contain"
                    />
                    <Text style={styles.title}>CONFERÊNCIA DE ROTAS</Text>
                    <Text style={styles.subtitle}>SplogSystem</Text>
                </View>

                {/* Card */}
                <View style={styles.card}>

                    {/* Campo de digitação */}
                    <Text style={styles.fieldLabel}>Número da Nota / Código</Text>
                    <View style={styles.row}>
                        <TextInput
                            ref={inputRef}
                            style={styles.input}
                            value={termo}
                            onChangeText={setTermo}
                            placeholder="Digite ou cole aqui..."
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

                    {/* Separador */}
                    <View style={styles.separator}>
                        <View style={styles.sepLine} />
                        <Text style={styles.sepText}>ou</Text>
                        <View style={styles.sepLine} />
                    </View>

                    {/* Botão de scanner */}
                    <TouchableOpacity style={styles.scanBtn} onPress={abrirScanner} activeOpacity={0.85}>
                        <Text style={styles.scanBtnIcon}>📷</Text>
                        <Text style={styles.scanBtnText}>Escanear Código de Barras</Text>
                    </TouchableOpacity>

                </View>

                {/* Rodapé */}
                <Text style={styles.footer}>v1.0.0 · TMS Conferência</Text>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

// ── Estilos ──────────────────────────────────────────────────────────────────────

const BRAND = '#0b7fcc';
const GREEN = '#16a34a';
const BG = '#0a1929';
const CARD_BG = '#0d2137';
const BORDER = '#1a3a5c';

const styles = StyleSheet.create({
    // Tela principal
    root: { flex: 1, backgroundColor: BG },
    inner: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 16 },

    watermark: {
        position: 'absolute',
        width: '80%',
        height: '50%',
        alignSelf: 'center',
        top: '22%',
        opacity: 0.035,
        tintColor: '#4fc3f7',
    },

    // Cabeçalho
    header: { alignItems: 'center', marginBottom: 28 },
    logo: { width: 64, height: 64, marginBottom: 12, borderRadius: 16 },
    title: {
        fontSize: 20,
        fontWeight: '900',
        color: '#fff',
        letterSpacing: 2,
        textAlign: 'center',
    },
    subtitle: {
        fontSize: 12,
        color: '#4fc3f7',
        letterSpacing: 3,
        marginTop: 4,
        textTransform: 'uppercase',
    },

    // Card
    card: {
        backgroundColor: CARD_BG,
        borderRadius: 22,
        padding: 24,
        borderWidth: 1,
        borderColor: BORDER,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.5,
        shadowRadius: 20,
        elevation: 12,
    },

    fieldLabel: {
        fontSize: 11,
        color: '#5a8ab0',
        textTransform: 'uppercase',
        letterSpacing: 1.2,
        marginBottom: 8,
    },
    row: { flexDirection: 'row', gap: 8 },
    input: {
        flex: 1,
        backgroundColor: BG,
        borderWidth: 1.5,
        borderColor: BORDER,
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingVertical: 14,
        color: '#fff',
        fontSize: 16,
        letterSpacing: 0.5,
    },
    searchBtn: {
        backgroundColor: BRAND,
        borderRadius: 14,
        width: 54,
        justifyContent: 'center',
        alignItems: 'center',
    },
    searchBtnDisabled: { opacity: 0.4 },
    searchBtnText: { fontSize: 22 },

    // Separador
    separator: {
        flexDirection: 'row',
        alignItems: 'center',
        marginVertical: 20,
    },
    sepLine: { flex: 1, height: 1, backgroundColor: BORDER },
    sepText: { color: '#3a607e', marginHorizontal: 14, fontSize: 13, fontWeight: '600' },

    // Botão scanner
    scanBtn: {
        backgroundColor: '#052e16',
        borderRadius: 16,
        paddingVertical: 18,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        borderWidth: 1.5,
        borderColor: '#14532d',
    },
    scanBtnIcon: { fontSize: 24 },
    scanBtnText: { color: '#4ade80', fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },

    // Rodapé
    footer: {
        marginTop: 20,
        textAlign: 'center',
        color: '#1e3a52',
        fontSize: 11,
    },

    // Tela do scanner
    scanScreen: { flex: 1, backgroundColor: '#000' },
    scanMiraWrap: { ...StyleSheet.absoluteFillObject },
    scanTopBlur: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMiraRow: { flexDirection: 'row', height: 200 },
    scanSideBlur: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    scanMira: {
        width: 280,
        height: 200,
        position: 'relative',
    },
    scanBottomBlur: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        paddingTop: 16,
    },
    scanHint: { color: '#4fc3f7', fontSize: 14, letterSpacing: 0.5 },

    // Cantos da mira
    corner: {
        position: 'absolute',
        width: 26,
        height: 26,
        borderColor: '#4fc3f7',
        borderWidth: 3,
    },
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
});
