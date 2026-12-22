import React, {
  createContext,
  useState,
  useEffect,
  useContext,
  useCallback
} from 'react';

import { ClienteContext } from './ClienteContext';
import { CreditoContext } from './CreditoContext';
import { EstadisticasContext } from './EstadisticasContext';
import { ProductosContext } from './ProductosContext';
import { PeriodoContext } from './PeriodoContext';

import API from '../Environment/config';

import date from 'date-and-time';
import alertify from 'alertifyjs';

import { useReactToPrint } from 'react-to-print';

export const FacturaContext = createContext();

const END_POINT = {
  guardarCredito: 'api/creditos',
  guardarFactura: 'api/facturas',
  guardarProforma: 'api/proformas',
  obtenerFactura: 'api/facturas/impresion/reimpresion/',
  sustituirFactura: (id) => `api/facturas/${id}/sustituir`,
  formasPago: 'api/forma-pagos',
  obtenerProformas: 'api/proformas',
  obtenerProforma: 'api/proformas/obtener',
  eliminarProforma: 'api/proformas/eliminar/'
};

const FacturaProvider = (props) => {
  const now = new Date();
  const [factura, setFactura] = useState([]);
  const [esProforma, setEsProforma] = useState(false);
  const [factura_id, setFactura_id] = useState(-1);

  const [fechaFactura, setFechaFactura] = useState('-');
  const { currentCliente, setCurrentCliente } = useContext(ClienteContext);
  const { setRecargarListaCreditos } = useContext(CreditoContext);
  // Productos
  const {
    productos,
    setProductos,
    productosTemp,
    setProductosTemp,
    productosTemp2,
    setProductosTemp2
  } = useContext(ProductosContext);
  const { periodo } = useContext(PeriodoContext);

  const { setIsReload } = useContext(EstadisticasContext);

  const [observacion, setObservacion] = useState('');
  const [productosFactura, setProductosFactura] = useState([]);
  const [credito, setCredito] = useState(false);
  const [creditoFP, setCreditoFP] = useState(false);
  const [fechaLimiteCredito, setFechaLimiteCredito] = useState(null);
  const [permitirBotonCredito, setPermitirBotonCredito] = useState(true);
  const [numeroItems, SetNumeroItems] = useState(1);
  const [formasPago, setFormasPago] = useState({});
  const [reloadProforma, setReloadProforma] = useState(true);
  const [proformas, setProformas] = useState([]);
  const [proforma, setProforma] = useState([]);
  const [proformasTemp, setProformasTemp] = useState([]);
  // Modo modificación: factura del histórico que se va a sustituir (null = venta normal).
  const [facturaModificar, setFacturaModificar] = useState(null);

  /**
   * Carga en el POS una factura del histórico para modificarla.
   * - row: fila del histórico (ver FacturasController::historiofacturas).
   * - listaProductos: productos tal como vienen de la API (stock real actual).
   * Las cantidades de la factura original se consideran "devueltas" en la base inmutable
   * (productosTemp2), igual que una venta en curso: base = stock disponible, lista = base - carrito.
   */
  const cargarFacturaModificar = async (row, listaProductos = []) => {
    const porId = {};
    listaProductos.forEach((p) => { porId[p.id] = p; });

    const devuelto = {};
    const agrupados = {};
    row.detalles.forEach((d) => {
      const cantidad = +d.cantidad;
      devuelto[d.idProducto] = (devuelto[d.idProducto] || 0) + cantidad;
      const key = d.idProducto + '|' + d.precio_tipo;
      if (agrupados[key]) {
        agrupados[key].cantidad += cantidad;
        agrupados[key].totalBruto = trunc(agrupados[key].totalBruto + +d.subtotal, 4);
        agrupados[key].total = obtienePrecioBruto(agrupados[key].totalBruto);
        return;
      }
      const p = porId[d.idProducto] || {};
      const totalBruto = +d.subtotal;
      agrupados[key] = {
        cantidad,
        id: d.idProducto,
        nombre: p.nombre || d.producto,
        precio_publico: p.precio_publico,
        precio_tecnico: p.precio_tecnico,
        precio_distribuidor: p.precio_distribuidor,
        total: obtienePrecioBruto(totalBruto),
        totalBruto,
        tipoPrecio: d.precio_tipo,
        stock: p.stock
      };
    });

    const base = listaProductos.map((p) =>
      devuelto[p.id] ? { ...p, stock: +p.stock + devuelto[p.id] } : p
    );
    setProductosTemp2(base);
    setProductos([...listaProductos]);
    setProductosTemp([...listaProductos]);

    // Formas de pago (solo contado). El estado del POS las indexa por `nombre` de la forma de pago.
    let fp = {};
    if (!row.es_credito && row.formasPago?.length) {
      try {
        const resp = await API.get(END_POINT.formasPago);
        const catalogo = resp.data || [];
        row.formasPago.forEach((f) => {
          const cat = catalogo.find((c) => c.id === f.forma_pago_id);
          if (cat) {
            const prev = fp[cat.nombre]?.valor || 0;
            fp[cat.nombre] = { id: cat.id, valor: +prev + +f.valor };
          }
        });
      } catch (e) {
        fp = {};
      }
    }

    const abonos = row.es_credito
      ? (row.formasPago || []).reduce((s, f) => s + +f.valor, 0)
      : 0;

    setEsProforma(false);
    setProductosFactura(Object.values(agrupados));
    setObservacion(row.observacion || '');
    setFormasPago(fp);
    setCredito(!!row.es_credito);
    setCreditoFP(false);
    setFechaLimiteCredito(row.es_credito ? row.fecha_limite_credito || null : null);
    setPermitirBotonCredito(true);
    setFacturaModificar({
      id: row.id,
      fecha: row.fecha,
      total: +row.total,
      es_credito: !!row.es_credito,
      abonos
    });
  };

  // Devuelve un mensaje de error si la modificación no se puede guardar, o null.
  const validarModificacion = () => {
    if (productosFactura.length < 1) return 'No ha seleccionado productos aún.';
    if (!currentCliente?.id) return 'Seleccione un cliente';
    if (!credito) {
      const suma = Object.values(formasPago).reduce((s, fp) => s + +(fp?.valor || 0), 0);
      const sumaR = Math.round(suma * 100) / 100;
      const totalR = Math.round(+totales.total * 100) / 100;
      if (sumaR > 0 && sumaR !== totalR) {
        return `La suma de las formas de pago ($${sumaR.toFixed(2)}) no coincide con el total de la factura ($${totalR.toFixed(2)}). Ajuste las formas de pago.`;
      }
    }
    return null;
  };

  const cancelarModificacion = () => {
    setFacturaModificar(null);
  };

  const eliminarProforma = async (proforma) => {
    const response = await API.post(END_POINT.eliminarProforma + proforma.id);
    setReloadProforma(true);
    return response.data;
  };

  const setDefaultDataInvoice = (objeto) => {
    const resultado = objeto.detalles_proforma.map((detalle) => {
      const {
        cantidad,
        producto_id: id,
        producto: {
          nombre,
          precio_publico,
          precio_tecnico,
          precio_distribuidor,
          stock
        }
      } = detalle;

      const totalBruto = cantidad * precio_publico;
      const total = obtienePrecioBruto(totalBruto); // Calcula el total con base en alguna fórmula

      return {
        cantidad,
        id,
        nombre,
        precio_publico,
        precio_tecnico,
        precio_distribuidor,
        total,
        totalBruto,
        tipoPrecio: 'publico',
        stock
      };
    });
    setObservacion(objeto.observacion);
    setProductosFactura(resultado);
    return objeto.cliente;
  };

  const [totales, setTotales] = useState({
    subtotal: 0,
    iva: 0,
    total: 0
  });

  const [fechaEmision, setFechaEmision] = useState(
    date.format(now, 'YYYY-MM-DD[T]HH:mm')
  );
  const [fechaVencimiento, setFechaVencimiento] = useState(
    date.format(date.addDays(now, 15), 'YYYY-MM-DD')
  );

  const [currentPrecio, setCurrentPrecio] = useState('publico');

  var totalParcial = 0;

  const redondear = (valor) => {
    return trunc(valor, 4);
  };
  const obtienePrecioBruto = (precioNeto) => {
    return redondear(precioNeto / 1.15);
  };

  const tieneStock = async (producto) => {
    let hasStock = true;
    await productos.map((item) => {
      if (item.id == producto.id) {
        if (item.stock === 0) {
          hasStock = false;
        }
      }
    });
    return hasStock;
  };

  const actualizarStockProductosCantidad = async (producto, numItems = 1) => {
    var productoNuevo = [];
    var productoReturn = [];
    const nuevoListado = productosTemp2.map((item) => {
      if (item.id == producto.id) {
        productoNuevo = {
          ...item,
          stock: item.stock - numItems
        };

        productoReturn = {
          ...item,
          stock: item.stock - numItems
        };
      } else
        productoNuevo = {
          ...item,
          stock: item.stock
        };

      return productoNuevo;
    });

    setProductos(nuevoListado);
    setProductosTemp(nuevoListado);
    return productoReturn;
  };
  const actualizarStockProductos = async (producto, numItems = 1) => {
    var productoNuevo = [];
    var productoReturn = [];
    const nuevoListado = productos.map((item) => {
      if (item.id == producto.id) {
        productoNuevo = {
          ...item,
          stock: item.stock - numItems
        };

        productoReturn = {
          ...item,
          stock: item.stock - numItems
        };
      } else
        productoNuevo = {
          ...item,
          stock: item.stock
        };

      return productoNuevo;
    });

    setProductos(nuevoListado);
    setProductosTemp(nuevoListado);
    return productoReturn;
  };

  const actualizarStockProductosGPT = async (producto, numItems = 1) => {
    const nuevoListado = productos.reduce((listaActualizada, item) => {
      if (item.id === producto.id) {
        const productoNuevo = {
          ...item,
          stock: item.stock - numItems
        };
        return [...listaActualizada, productoNuevo];
      }
      return [...listaActualizada, item];
    }, []);
    // alert(JSON.stringify(nuevoListado));
    setProductos(nuevoListado);
    setProductosTemp(nuevoListado);

    const productoReturn = []; // nuevoListado.find((item) => item.id === producto.id);

    return productoReturn;
  };

  const actualizarStockProductosGPT4 = useCallback(
    async (producto, numItems = 1) => {
      const nuevoListado = productos.reduce((listaActualizada, item) => {
        if (item.id === producto.id) {
          const productoActualizado = {
            ...item,
            stock: item.stock - numItems
          };
          return [...listaActualizada, productoActualizado];
        }
        return [...listaActualizada, item];
      }, []);

      setProductos(nuevoListado);
      setProductosTemp(nuevoListado);

      // const productoActualizado = nuevoListado.find(
      //   (item) => item.id === producto.id
      // );

      return [];
    },
    [productos]
  );

  const restarStockProductos = async (producto, numItems = 1) => {
    var productoNuevo = [];
    var productoReturn = [];
    const nuevoListado = productos.map((item) => {
      if (item.id == producto.id) {
        productoNuevo = {
          ...item,
          stock: item.stock + numItems
        };

        productoReturn = {
          ...item,
          stock: item.stock + numItems
        };
      } else
        productoNuevo = {
          ...item,
          stock: item.stock
        };

      return productoNuevo;
    });

    setProductos(nuevoListado);
    setProductosTemp(nuevoListado);
    return productoReturn;
  };
  const agregarProductoFactura = async (producto, cantidadInicial = 1) => {
    if (!esProforma && +producto.stock < cantidadInicial) {
      alertify.error('El producto no tiene Stock', 2);
      return;
    }
    setPermitirBotonCredito(true);

    if (currentPrecio === 'publico') totalParcial = cantidadInicial * producto.precio_publico;
    if (currentPrecio === 'tecnico') totalParcial = cantidadInicial * producto.precio_tecnico;
    if (currentPrecio === 'mayorista') totalParcial = cantidadInicial * producto.precio_distribuidor;

    const newProduct = {
      cantidad: cantidadInicial,
      id: producto.id,
      nombre: producto.nombre,
      precio_publico: producto.precio_publico,
      precio_tecnico: producto.precio_tecnico,
      precio_distribuidor: producto.precio_distribuidor,
      total: obtienePrecioBruto(totalParcial),
      totalBruto: totalParcial,
      tipoPrecio: currentPrecio,
      stock: producto.stock
    };

    let productoExistente = null;
    productosFactura.forEach((product) => {
      if (
        product.id === newProduct.id &&
        product.tipoPrecio === newProduct.tipoPrecio
      ) {
        productoExistente = product;
      }
    });

    if (productoExistente) {
      sumarStockProductoFactura(productoExistente, cantidadInicial);
      return;
    }

    if (!esProforma) {
      await actualizarStockProductosGPT(newProduct, cantidadInicial);
    }
    setProductosFactura([...productosFactura, newProduct]);
    calcularTotalesFactura(productosFactura);
  };

  const resetearStock = async (producto, cantidad) => {
    var productoNuevo = [];
    var productoReturn = [];
    const nuevoListado = productosTemp2.map((item) => {
      if (item.id == producto.id) {
        productoNuevo = {
          ...item,
          stock: item.stock - parseInt(cantidad)
        };
      } else
        productoNuevo = {
          ...item,
          stock: item.stock
        };

      return productoNuevo;
    });

    setProductos(nuevoListado);
    setProductosTemp(nuevoListado);
    return productoReturn;
  };
  const eliminarProductoFactura = async (objProducto, cantidad) => {
    if (!esProforma) {
      resetearStock(objProducto, cantidad);
    }

    const results = productosFactura.filter((producto) => {
      return !(
        producto.id === objProducto.id &&
        producto.tipoPrecio === objProducto.tipoPrecio
      );
    });
    setProductosFactura(results);
  };

  const sumarStockProductoFacturaCantidad = async (
    prm_Producto,
    numItems = 1
  ) => {
    if (!esProforma) {
      const tiene = await tieneStock(prm_Producto);

      if (!tiene) {
        alertify.error('Ya no quedan mas unidades para este producto.', 2);
        return;
      }

      await actualizarStockProductos(prm_Producto, numItems);
    }

    // SetNumeroItems(numeroItems + numItems);
    let totalParcial = 0;
    const results = productosFactura.map((producto) => {
      if (
        producto.id === prm_Producto.id &&
        producto.tipoPrecio === prm_Producto.tipoPrecio
      ) {
        if (producto.tipoPrecio === 'publico')
          totalParcial = producto.precio_publico;

        if (producto.tipoPrecio === 'tecnico')
          totalParcial = producto.precio_tecnico;

        if (producto.tipoPrecio === 'mayorista')
          totalParcial = producto.precio_distribuidor;

        return {
          ...producto,
          cantidad: +numItems,

          total: obtienePrecioBruto(trunc(+numItems * totalParcial, 4)),
          totalBruto: trunc(+numItems * totalParcial, 4)
        };
      }
      return producto;
    });

    setProductosFactura(results);
  };

  const actualizarProductosFactura = (prm_Producto, canActual) => {
    let totalParcial = 0;
    const results = productosFactura.map((producto) => {
      if (
        producto.id === prm_Producto.id &&
        producto.tipoPrecio === prm_Producto.tipoPrecio
      ) {
        if (producto.tipoPrecio === 'publico')
          totalParcial = producto.precio_publico;

        if (producto.tipoPrecio === 'tecnico')
          totalParcial = producto.precio_tecnico;

        if (producto.tipoPrecio === 'mayorista')
          totalParcial = producto.precio_distribuidor;

        return {
          ...producto,
          cantidad: canActual,

          total: obtienePrecioBruto(trunc(canActual * totalParcial, 4)),
          totalBruto: trunc(canActual * totalParcial, 4)
        };
      }
      return producto;
    });

    setProductosFactura(results);
  };
  const sumarStockProductoFactura = async (prm_Producto, numItems = 1) => {
    if (!esProforma) {
      const tiene = await tieneStock(prm_Producto);

      if (!tiene) {
        alertify.error('Ya no quedan mas unidades para este producto.', 2);
        return;
      }

      await actualizarStockProductos(prm_Producto, numItems);
    }

    // SetNumeroItems(numeroItems + numItems);
    let totalParcial = 0;
    const results = productosFactura.map((producto) => {
      if (
        producto.id === prm_Producto.id &&
        producto.tipoPrecio === prm_Producto.tipoPrecio
      ) {
        if (producto.tipoPrecio === 'publico')
          totalParcial = producto.precio_publico;

        if (producto.tipoPrecio === 'tecnico')
          totalParcial = producto.precio_tecnico;

        if (producto.tipoPrecio === 'mayorista')
          totalParcial = producto.precio_distribuidor;

        return {
          ...producto,
          cantidad: producto.cantidad + numItems,

          total: obtienePrecioBruto(
            trunc((producto.cantidad + numItems) * totalParcial, 4)
          ),
          totalBruto: trunc((producto.cantidad + numItems) * totalParcial, 4)
        };
      }
      return producto;
    });

    setProductosFactura(results);
  };

  const restarStockProductoFactura = async (prm_Producto, numItems = 1) => {
    const results = productosFactura.map((producto) => {
      if (
        producto.id === prm_Producto.id &&
        producto.tipoPrecio === prm_Producto.tipoPrecio
      ) {
        if (producto.cantidad > 1) {
          if (!esProforma) {
            restarStockProductos(prm_Producto, numItems);
          }
          SetNumeroItems(numeroItems - numItems);

          if (producto.tipoPrecio === 'publico')
            totalParcial = producto.precio_publico;

          if (producto.tipoPrecio === 'tecnico')
            totalParcial = producto.precio_tecnico;

          if (producto.tipoPrecio === 'mayorista')
            totalParcial = producto.precio_distribuidor;

          return {
            ...producto,
            cantidad: producto.cantidad - 1,
            total: obtienePrecioBruto(
              trunc((producto.cantidad - 1) * totalParcial, 4)
            ),
            totalBruto: trunc((producto.cantidad - 1) * totalParcial, 4)
          };
        }
      }
      return producto;
    });

    setProductosFactura(results);
  };

  const limpiarFactura = () => {
    setProductosFactura([]);
    setObservacion('');
    setFormasPago({});
    setCredito(false);
    setCreditoFP(false);
    setFechaLimiteCredito(null);
    setPermitirBotonCredito(true);
    setEsProforma(false);
    setFacturaModificar(null);
    setProductos([...productosTemp2]);
    setProductosTemp([...productosTemp2]);
    setCurrentCliente({ cedula: '', nombres: '-SELECCIONE-' });
  };

  function trunc(x, posiciones = 0) {
    var s = x.toString();
    var l = s.length;
    var decimalLength = s.indexOf('.') + 1;
    var numStr = s.substr(0, decimalLength + posiciones);
    return Number(numStr);
  }
  const calcularTotalesFactura = async () => {
    console.log('calcularTotalesFactura...', productosFactura);
    var subtotal = 0;
    var iva = 0;
    var total = 0;
    var subTotalBruto = 0;
    await productosFactura.map((producto) => {
      subtotal = subtotal + producto.total;
      subTotalBruto = subTotalBruto + producto.totalBruto;
    });

    //   iva = Math.round(subtotal * 0.15 * 100) / 100;
    iva = trunc(subtotal * 0.15, 4);

    // total = Math.round((subtotal + iva) * 100) / 100;
    total = subTotalBruto;
    setTotales({
      subtotal: trunc(subtotal, 4),
      iva,
      total
    });
  };

  const guardarComoProforma = async () => {
    const detalles = productosFactura.map((detalle) => {
      return {
        producto_id: detalle.id,
        cantidad: detalle.cantidad,
        subtotal: detalle.totalBruto,
        precio_tipo: detalle.tipoPrecio
      };
    });

    var proforma = {
      cabecera: {
        cliente_id: currentCliente.id,
        usuario_id: localStorage.getItem('user_id'),
        forma_pago_id: 1,
        fecha_emision: fechaEmision.replace('T', ' '),
        fecha_vencimiento: fechaVencimiento,

        subtotal: totales.subtotal,
        iva: totales.iva,
        total: totales.total,
        observacion: observacion,
        estado: 'pendiente'
      },
      detalle: [...detalles]
    };

    //alert(JSON.stringify(proforma));

    const response = await API.post(END_POINT.guardarProforma, proforma);
    setReloadProforma(true);
    return {
      status: 200,
      mensaje: 'Proforma Guardada',
      codigoFac: response?.data?.proforma?.id
    };
  };
  const guardarComoCredito = async () => {
    const now = new Date();

    var fechaCredito = date.format(now, 'YYYY-MM-DD HH:mm:ss');
    var detalle = [];

    const credito = {
      cabecera: {
        cliente_id: currentCliente.id,
        fecha: fechaCredito,
        detalle: observacion === '' ? 'CREDITO' : observacion,
        saldo: totales.total,
        total: totales.total,
        periodo_id: periodo.id,
        fecha_limite: fechaLimiteCredito || null
      },
      detalle,
      formasPago: creditoFP ? formasPago : {}
    };

    const respuesta = await API.post(END_POINT.guardarCredito, credito);

    return respuesta.data;
  };

  //
  // Guardar factura.

  // Modificación: anula la factura original y crea una nueva con su misma fecha/período (backend).
  const guardarModificacion = async (motivo) => {
    const detalles = productosFactura.map((detalle) => ({
      producto_id: detalle.id,
      cantidad: detalle.cantidad,
      subtotal: detalle.totalBruto,
      precio_tipo: detalle.tipoPrecio
    }));

    const payload = {
      cabecera: {
        cliente_id: currentCliente.id,
        subtotal: totales.subtotal,
        iva: totales.iva,
        total: totales.total,
        observacion: observacion,
        es_credito: credito,
        fecha_limite: credito ? fechaLimiteCredito : null
      },
      detalle: detalles,
      formasPago: credito ? (creditoFP ? formasPago : {}) : formasPago,
      motivo,
      usuario: localStorage.getItem('nombres') || localStorage.getItem('user_id')
    };

    const response = await API.post(
      END_POINT.sustituirFactura(facturaModificar.id),
      payload
    );

    if (response.data.estado !== 200) {
      return { status: 500, mensaje: response.data?.Message };
    }

    setFactura_id(response.data.factura.id);
    setFechaFactura(response.data.factura.fecha);
    setIsReload(true);
    if (credito) setRecargarListaCreditos(true);
    setFormasPago({});
    setFacturaModificar(null);

    return {
      status: 200,
      mensaje: response.data.Message,
      codigoFac: response.data.factura.id
    };
  };

  const guardarFactura = async (opciones = {}) => {
    if (productosFactura.length < 1)
      return { status: 500, mensaje: 'No ha seleccionado productos aún.' };

    if (currentCliente.cedula === '')
      return { status: 500, mensaje: 'Seleccione un cliente' };

    if (facturaModificar) {
      return guardarModificacion(opciones.motivo);
    }

    if (esProforma) {
      const responseProforma = await guardarComoProforma();
      setFactura_id(responseProforma?.codigoFac);
    //  setEsProforma(false);
      return responseProforma;
    }

    // var ExisteFormaPago = Object.keys(formasPago).length > 0;

    // if (!ExisteFormaPago)
    //   return {
    //     status: 500,
    //     mensaje: 'Seleccione la forma de pago para continuar.'
    //   };

    var mensaje_res = 'Factura Guardada';
    var credito_id = -1;

    if (credito) {
      const respuesta = await guardarComoCredito();
      if (respuesta.estado === 200) {
        credito_id = respuesta.credito.id;

        mensaje_res = 'Factura Guardada como Crédito';
      } else {
        mensaje_res = 'Error al guardar el credito.';
      }
    }

    const detalles = productosFactura.map((detalle) => {
      return {
        producto_id: detalle.id,
        cantidad: detalle.cantidad,
        subtotal: detalle.totalBruto,
        precio_tipo: detalle.tipoPrecio
      };
    });
    const now = new Date();

    var fechaFactura = date.format(now, 'YYYY-MM-DD HH:mm:ss');

    var factura = {
      cabecera: {
        cliente_id: currentCliente.id,
        fecha: fechaFactura,
        subtotal: totales.subtotal,
        iva: totales.iva,
        total: totales.total,
        observacion: observacion,
        es_credito: credito,
        credito_id: credito_id,
        estado: credito ? 'credito' : 'cerrada',
        periodo_id: periodo.id
      },
      detalle: [...detalles],
      formasPago: formasPago
    };
    // alert(JSON.stringify(factura));
    const response = await API.post(END_POINT.guardarFactura, factura);

    if (response.data.estado !== 200) {
      return { status: 500, mensaje: response.data?.Message };
    }

    setFactura_id(response.data.factura.id); // New

    setFechaFactura(response.data.factura.fecha);

    setIsReload(true); // ReloadEstadisticas.

    if (credito) {
      setRecargarListaCreditos(true);
    }
    setFormasPago({});
    // setProductosFactura([]);
    // setObservacion se limpia en onAfterPrint de BotonGuardarFactura para que aparezca en la impresión
    // setCurrentCliente({
    //   cedula: '',
    //   nombres: ''
    // });

    return {
      status: 200,
      mensaje: mensaje_res,
      codigoFac: response.data.factura.id
    };
    // console.log(response)
  };

  const fn_obtenerFactura = async (idFactura) => {
    const response = await API.get(END_POINT.obtenerFactura + idFactura);
    setFactura(response.data);
    return { codigo: 200, mensaje: 'Ok', factura: response.data };
  };

  const obtenerProformas = async () => {
    const response = await API.get(END_POINT.obtenerProformas);
    setProformas(response.data);
    setProformasTemp(response.data);
  };



  const fn_obtenerProforma = async (idProforma) => {
    const proforma = {
      idProforma: idProforma
    };

    const response = await API.post(END_POINT.obtenerProforma, proforma);
    setProforma(response.data);
    return response.data;
  };


  useEffect(() => {
    calcularTotalesFactura();

    if (reloadProforma) {
      obtenerProformas();
      setReloadProforma(false);
  
    }
  }, [productosFactura, reloadProforma]);

  return (
    <>
      <FacturaContext.Provider
        value={{
          fn_obtenerProforma,
          facturaModificar,
          cargarFacturaModificar,
          cancelarModificacion,
          validarModificacion,
          proforma, setProforma,
          productosFactura,
          setProductosFactura,
          agregarProductoFactura,
          sumarStockProductoFactura,
          restarStockProductoFactura,
          eliminarProductoFactura,
          totales,
          setObservacion,
          observacion,
          guardarFactura,
          currentPrecio,
          setCurrentPrecio,
          credito,
          setCredito,
          fechaLimiteCredito,
          setFechaLimiteCredito,
          factura_id,
          setFactura_id,
          fechaFactura,
          factura,
          setFactura,
          fn_obtenerFactura,
          numeroItems,
          SetNumeroItems,
          sumarStockProductoFacturaCantidad,
          productos,
          actualizarStockProductosCantidad,
          calcularTotalesFactura,
          actualizarProductosFactura,
          formasPago,
          setFormasPago,
          setCreditoFP,
          creditoFP,
          permitirBotonCredito,
          setPermitirBotonCredito,
          esProforma,
          setEsProforma,
          fechaEmision,
          setFechaEmision,
          fechaVencimiento,
          setFechaVencimiento,
          reloadProforma,
          setReloadProforma,
          proformas,
          setProformas,
          proformasTemp,
          setProformasTemp,
          setDefaultDataInvoice,
          eliminarProforma,
          limpiarFactura
        }}
      >
        {props.children}
      </FacturaContext.Provider>
    </>
  );
};

export default FacturaProvider;
