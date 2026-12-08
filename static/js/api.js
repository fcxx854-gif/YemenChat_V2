window.Wasl = window.Wasl || {};

Wasl.api = async function (path, method = 'GET', body = null) {
    if (!Wasl.backend) {
        throw new Error('محرك البيانات غير جاهز بعد.');
    }
    return await Wasl.backend.request(path, method, body);
};
